"""One cursor for both status streams, checkpointed after at most one delivery."""

import os
from collections.abc import Callable, Mapping
from hashlib import sha256
from typing import Literal
from uuid import UUID

import dagster as dg
from analytics_client_config.run_tags import LOADS_RAW
from dagster._core.storage.tags import (
    AUTO_RETRY_RUN_ID_TAG,
    PARTITION_NAME_TAG,
    RETRY_NUMBER_TAG,
    WILL_RETRY_TAG,
)
from pydantic import BaseModel, Field

from analytics_ingestion.client import ClientConfig, client_config
from analytics_ingestion.kit.calendar_ticks import regular_run
from analytics_ingestion.linear import Incident, Linear, read_key

STATUSES = (dg.DagsterEventType.RUN_SUCCESS, dg.DagsterEventType.RUN_FAILURE)
PAGE = 50
Kind = Literal["load", "build"]


class Streak(BaseModel):
    issue: str | None = None
    once: bool = False
    last_run: str | None = None


class Cursor(BaseModel):
    team: str
    through: int
    initial_run: int
    jobs: dict[str, Streak] = Field(default_factory=dict)
    held: dict[str, int] = Field(default_factory=dict)

    def observe(self, run: dg.DagsterRun, kind: Kind) -> Incident | None:
        job = f"{kind}:{run.job_name}"
        state = self.jobs.setdefault(job, Streak())
        if state.last_run == run.run_id:
            return None
        state.last_run = run.run_id
        # Only failures matter while healthy, only successes while open.
        if run.is_success != bool(state.issue):
            state.once = False
            return None
        if not state.once:
            state.once = True
            return None
        # Linear accepts client-generated UUIDv4-format IDs. Use the same opaque
        # bits on replay, including after a lost reply or interrupted tick.
        seed = f"linear:{self.team}:{run.run_id}"
        token = str(UUID(bytes=sha256(seed.encode()).digest()[:16], version=4))
        if state.issue:
            self.jobs[job] = Streak(last_run=run.run_id)
            return Incident(kind, state.issue, token)
        self.jobs[job] = Streak(issue=token, last_run=run.run_id)
        return Incident(kind, token)


def kind_of(run: dg.DagsterRun) -> Kind | None:
    origin = run.remote_job_origin
    if not origin or PARTITION_NAME_TAG in run.tags or not regular_run(run):
        return None
    if origin.location_name == "ingestion" and LOADS_RAW.items() <= run.tags.items():
        return "load"
    if origin.location_name == "transformations" and run.job_name == "dbt_build":
        return "build"
    return None


def latest(instance: dg.DagsterInstance) -> int:
    return max(
        (
            record.storage_id
            for status in STATUSES
            for record in instance.fetch_run_status_changes(status, limit=1).records
        ),
        default=0,
    )


def page(instance: dg.DagsterInstance, after: int, end: int) -> list[dg.EventLogRecord]:
    # Freeze an upper bound before either read. Taking PAGE *after* merging
    # avoids advancing past a full page of events of the opposite status.
    records: list[dg.EventLogRecord] = []
    for status in STATUSES:
        query = dg.RunStatusChangeRecordsFilter(
            event_type=status, after_storage_id=after, before_storage_id=end + 1
        )
        records.extend(
            instance.fetch_run_status_changes(query, limit=PAGE, ascending=True).records
        )
    return sorted(records, key=lambda item: item.storage_id)[:PAGE]


def retry_state(
    instance: dg.DagsterInstance, run: dg.DagsterRun
) -> Literal["wait", "skip", "count"]:
    if not run.is_finished:
        return "wait"
    if run.is_success:
        return "count"
    if AUTO_RETRY_RUN_ID_TAG in run.tags:
        return "skip"
    # A crash between creating a retry and tagging its parent leaves only the
    # child link. Manual re-executions do not carry a retry number.
    group = instance.get_run_group(run.run_id)
    if group and any(
        child.parent_run_id == run.run_id and RETRY_NUMBER_TAG in child.tags
        for child in group[1]
    ):
        return "skip"
    decision = run.tags.get(WILL_RETRY_TAG)
    if decision is None:
        return "wait" if instance.run_retries_enabled else "count"
    # The daemon can still give up and change true to false before launch.
    return "count" if decision == "false" else "wait"


def eligible(instance: dg.DagsterInstance, run: dg.DagsterRun, baseline: int) -> bool:
    root = run.root_run_id if RETRY_NUMBER_TAG in run.tags else None
    first = instance.get_run_record_by_id(root or run.run_id)
    return first is not None and first.storage_id > baseline


def first_terminal(instance: dg.DagsterInstance, event: dg.EventLogRecord) -> bool:
    # A monitor and a worker can both report a terminal event. The per-run
    # log can use different storage IDs from the shared status index.
    first = instance.get_records_for_run(event.run_id, of_type=set(STATUSES), limit=1)
    return bool(
        first.records and first.records[0].event_log_entry == event.event_log_entry
    )


def process(
    instance: dg.DagsterInstance,
    cursor: Cursor,
    event: dg.EventLogRecord,
    held_job: str | None,
) -> Incident | Literal["wait"] | None:
    run = instance.get_run_by_id(event.run_id)
    if not run or not (kind := kind_of(run)):
        return None
    job = f"{kind}:{run.job_name}"
    if job != held_job and (held_job or job in cursor.held):
        return None
    if not eligible(instance, run, cursor.initial_run) or not first_terminal(
        instance, event
    ):
        return None
    state = retry_state(instance, run)
    if state == "wait":
        cursor.held[job] = event.storage_id - 1
        return "wait"
    if state == "count" and run.is_success == (
        event.event_type == dg.DagsterEventType.RUN_SUCCESS
    ):
        return cursor.observe(run, kind)
    return None


def resume(instance: dg.DagsterInstance, cursor: Cursor, job: str) -> Incident | None:
    # Keep one offset, not an unbounded queue of subsequent runs, per held job.
    records = page(instance, cursor.held[job], cursor.through)
    for event in records:
        result = process(instance, cursor, event, job)
        if result == "wait":
            return None
        cursor.held[job] = event.storage_id
        if result:
            return result
    if len(records) < PAGE or cursor.held[job] >= cursor.through:
        del cursor.held[job]
    return None


def drain(instance: dg.DagsterInstance, cursor: Cursor) -> Incident | None:
    for job in list(cursor.held):
        if incident := resume(instance, cursor, job):
            return incident
    for event in page(instance, cursor.through, latest(instance)):
        result = process(instance, cursor, event, None)
        cursor.through = event.storage_id
        if isinstance(result, Incident):
            return result
    return None


def evaluate(
    context: dg.SensorEvaluationContext, team: str, send: Callable[[Incident], None]
) -> None:
    instance = context.instance
    cursor = Cursor.model_validate_json(context.cursor) if context.cursor else None
    if cursor is None or cursor.team != team:
        runs = instance.get_run_records(limit=1, order_by="id", ascending=False)
        cursor = Cursor(
            team=team,
            through=latest(instance),
            initial_run=runs[0].storage_id if runs else 0,
        )
    elif incident := drain(instance, cursor):
        send(incident)
    context.update_cursor(cursor.model_dump_json())


def build_definitions(config: ClientConfig, env: Mapping[str, str]) -> dg.Definitions:
    team = config.alerts.linear_team_id
    if team is None:
        return dg.Definitions()
    destination = Linear(team, read_key(env))

    def tick(context: dg.SensorEvaluationContext) -> None:
        evaluate(context, team, destination.send)

    sensor = dg.SensorDefinition(
        name="linear_run_incidents",
        evaluation_fn=tick,
        default_status=dg.DefaultSensorStatus.RUNNING,
        description="Reports repeated load or build failures and recoveries to Linear.",
    )
    return dg.Definitions(sensors=[sensor])


@dg.definitions
def defs() -> dg.Definitions:
    return build_definitions(client_config(), os.environ)
