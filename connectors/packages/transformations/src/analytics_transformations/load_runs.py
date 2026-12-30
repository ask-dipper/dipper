"""Read raw loads from the Dagster instance: the sensor that asks for a build
and the build that says which loads it read (ADR 0122) see the same runs."""

from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta

import dagster as dg
from analytics_client_config.run_tags import (
    DATASET,
    LOADS_RAW,
    REPAIR_KEY,
    TABLES,
    refresh_schedule_name,
)

# Backfills and the job behind its own Materialize button are internal to Dagster.
from dagster._core.definitions.assets.job.asset_job import IMPLICIT_ASSET_JOB_NAME
from dagster._core.execution.backfill import BulkActionsFilter, BulkActionStatus
from dagster._core.storage.tags import (
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

from analytics_transformations import dbt_trigger
from analytics_transformations.first_loads import Load, Loads
from analytics_transformations.refresh_rules import LOOKBACK, Arrival

# The run tag Dagster gives each run of a backfill, which is how a history
# load runs.
BACKFILL_TAG = "dagster/backfill"
# A history load that may still start or finish runs.
RUNNING_HISTORY = [
    BulkActionStatus.REQUESTED,
    BulkActionStatus.CANCELING,
    BulkActionStatus.FAILING,
]
# A history load that has ended, however it went.
ENDED_HISTORY = [
    BulkActionStatus.COMPLETED,
    BulkActionStatus.COMPLETED_SUCCESS,
    BulkActionStatus.COMPLETED_FAILED,
    BulkActionStatus.FAILED,
    BulkActionStatus.CANCELED,
]
# Dagster finds backfills by when they were created, not when they ended, so
# the sensor looks this far back. A history load runs for hours or days; one
# that runs longer asks for no build when it ends (ADR 0064).
ENDED_LOOKBACK = timedelta(days=30)
# A run that may be writing, and one that no longer is, however it went.
WRITING = [dg.DagsterRunStatus.STARTED, dg.DagsterRunStatus.CANCELING]
OVER = [
    dg.DagsterRunStatus.SUCCESS,
    dg.DagsterRunStatus.FAILURE,
    dg.DagsterRunStatus.CANCELED,
]
# The most loads of a kind a build reads to say which it includes.
MOST_READ = 2000
LoadsSince = Callable[[datetime], Loads]
Refreshes = Callable[[Sequence[str], datetime], Sequence[Arrival]]


def as_run(record: dg.RunRecord, success: float | None = None) -> dbt_trigger.Run:
    run = record.dagster_run
    origin = run.remote_job_origin
    return dbt_trigger.Run(
        run_id=run.run_id,
        job=run.job_name,
        location=origin.location_name if origin is not None else None,
        at=(
            record.update_timestamp
            if success is None
            else datetime.fromtimestamp(success, UTC)
        ),
        tags=run.tags,
        backfill=run.tags.get(BACKFILL_TAG),
        start_time=record.start_time,
        end_time=record.end_time,
        timed=success is not None,
    )


def succeeded(instance: dg.DagsterInstance, record: dg.RunRecord) -> dbt_trigger.Run:
    """A successful run at the time it succeeded, which no tag edit moves."""
    if (end := record.end_time) is not None:
        return as_run(record, end)
    events = instance.get_records_for_run(
        record.dagster_run.run_id,
        of_type=dg.DagsterEventType.RUN_SUCCESS,
        limit=1,
        ascending=False,
    ).records
    return as_run(record, events[0].timestamp if events else None)


def no_loads(_after: datetime) -> Loads:
    """For a build that runs outside Dagster."""
    return Loads()


def _moment(seconds: float | None) -> datetime | None:
    return None if seconds is None else datetime.fromtimestamp(seconds, UTC)


def _load(record: dg.RunRecord) -> Load:
    run = record.dagster_run
    dataset, tables = run.tags.get(DATASET), run.tags.get(TABLES)
    return Load(
        run.run_id,
        run.job_name,
        dataset.lower() if dataset else None,
        frozenset(tables.lower().split()) if tables else None,
        _moment(record.start_time),
        _moment(record.end_time),
        run.status is dg.DagsterRunStatus.SUCCESS,
    )


def loads_since(instance: dg.DagsterInstance) -> LoadsSince:
    """Every load still running, or that ended in any way, after an instant."""

    def read(after: datetime) -> Loads:
        found: dict[str, Load] = {}
        whole = True
        for statuses, updated in ((WRITING, None), (OVER, after)):
            for kind in (
                dg.RunsFilter(statuses=statuses, updated_after=updated, tags=LOADS_RAW),
                dg.RunsFilter(
                    statuses=statuses,
                    updated_after=updated,
                    job_name=IMPLICIT_ASSET_JOB_NAME,
                ),
            ):
                records = instance.get_run_records(filters=kind, limit=MOST_READ)
                whole = whole and len(records) < MOST_READ
                found.update(
                    (record.dagster_run.run_id, _load(record))
                    for record in records
                    if dbt_trigger.is_load(as_run(record))
                )
        return Loads(tuple(found.values()), whole)

    return read


def no_refreshes(_jobs: Sequence[str], _since: datetime) -> Sequence[Arrival]:
    """For a build that runs outside Dagster."""
    return ()


def _arrival(run: dbt_trigger.Run) -> Arrival | None:
    """The scheduled refresh a successful run was, or None for any other run:
    a history load, a repair of older days, or one a person started anew. Running
    a refresh again keeps its tags, so it stands for the same scheduled time."""
    at = run.tags.get(SCHEDULED_EXECUTION_TIME_TAG)
    if (
        not at
        or run.location != dbt_trigger.INGESTION_LOCATION
        or run.backfill is not None
        or run.tags.get(SCHEDULE_NAME_TAG) != refresh_schedule_name(run.job)
        or run.tags.get(RUN_KEY_TAG, "").endswith(REPAIR_KEY)
    ):
        return None
    scheduled = datetime.fromisoformat(at)
    return Arrival(run.job, scheduled, run.at) if scheduled.tzinfo else None


def refreshes(instance: dg.DagsterInstance) -> Refreshes:
    """The scheduled refreshes of the named loads that succeeded after an
    instant, and those before it that may be part of the same date."""

    def read(jobs: Sequence[str], since: datetime) -> Sequence[Arrival]:
        found: list[Arrival] = []
        for job in jobs:
            records = instance.get_run_records(
                filters=dg.RunsFilter(
                    job_name=job,
                    statuses=[dg.DagsterRunStatus.SUCCESS],
                    updated_after=since - LOOKBACK,
                    tags={SCHEDULE_NAME_TAG: refresh_schedule_name(job)},
                ),
                limit=MOST_READ,
            )
            arrivals = (_arrival(succeeded(instance, each)) for each in records)
            found += [each for each in arrivals if each is not None]
        return found

    return read


def _ended(
    instance: dg.DagsterInstance, backfill_id: str, ended: float
) -> dbt_trigger.EndedBackfill:
    records = instance.get_run_records(
        filters=dg.RunsFilter(
            tags={BACKFILL_TAG: backfill_id}, statuses=[dg.DagsterRunStatus.SUCCESS]
        )
    )
    jobs = sorted({run.job for run in map(as_run, records) if dbt_trigger.is_load(run)})
    return dbt_trigger.EndedBackfill(
        backfill_id, datetime.fromtimestamp(ended, UTC), tuple(jobs)
    )


def load_activity(
    instance: dg.DagsterInstance, after: datetime
) -> dbt_trigger.Activity:
    """Read active runs first so a load finishing between reads is not missed."""
    read = datetime.now(UTC)
    running = instance.get_backfills(
        filters=BulkActionsFilter(statuses=RUNNING_HISTORY)
    )
    ended = instance.get_backfills(
        filters=BulkActionsFilter(
            statuses=ENDED_HISTORY, created_after=read - ENDED_LOOKBACK
        )
    )
    active = instance.get_run_records(
        filters=dg.RunsFilter(statuses=[dg.DagsterRunStatus.STARTED])
    )
    return dbt_trigger.Activity(
        frozenset(backfill.backfill_id for backfill in running),
        tuple(
            _ended(instance, backfill.backfill_id, end)
            for backfill in ended
            if (end := backfill.backfill_end_timestamp) is not None
            and datetime.fromtimestamp(end, UTC) > after
        ),
        read,
        tuple(map(as_run, active)),
        frozenset(
            b.backfill_id
            for b in ended
            if b.status == BulkActionStatus.COMPLETED_SUCCESS
            and b.backfill_end_timestamp is not None
        ),
    )
