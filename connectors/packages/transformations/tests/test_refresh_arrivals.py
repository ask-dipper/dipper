"""Which runs meet a refresh rule, as Dagster stores them, and the schedules
that ask for a build at a rule's time of day (ADR 0123)."""

from datetime import UTC, datetime, time, timedelta

import dagster as dg
import pytest
from analytics_client_config.model_refresh import AfterLoads, AtTime, ModelRefresh
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    HISTORY_REFRESH,
    LOADS_RAW,
    REFRESH_DUE,
)

# Events and the remote origin types are internal; a run succeeds by an event.
from dagster._core.events import DagsterEvent, DagsterEventType
from dagster._core.remote_origin import RemoteJobOrigin, RemoteRepositoryOrigin

# Dagster's own tag names are internal.
from dagster._core.storage.tags import (
    BACKFILL_ID_TAG,
    PARENT_RUN_ID_TAG,
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

from analytics_transformations.defs import dbt_build
from analytics_transformations.load_runs import refreshes
from tests.build_runs import INGESTION

JOB = "touchpoints_load"
SCHEDULED = datetime(2026, 7, 4, 3, 30, tzinfo=UTC)
TAGS = {
    **LOADS_RAW,
    SCHEDULE_NAME_TAG: "touchpoints_refresh_schedule",
    SCHEDULED_EXECUTION_TIME_TAG: SCHEDULED.isoformat(),
    RUN_KEY_TAG: f"{JOB}:{SCHEDULED.isoformat()}",
}


def _succeed(
    instance: dg.DagsterInstance, run_id: str, tags: dict[str, str] | None = None
) -> None:
    given = {**TAGS, **(tags or {})}
    run = dg.DagsterRun(
        job_name=JOB,
        run_id=run_id,
        remote_job_origin=RemoteJobOrigin(
            RemoteRepositoryOrigin(INGESTION, "__repository__"), JOB
        ),
        status=dg.DagsterRunStatus.STARTED,
        tags={key: value for key, value in given.items() if value},
    )
    _ = instance.add_run(run)
    success = DagsterEvent(DagsterEventType.RUN_SUCCESS.value, JOB)
    instance.report_dagster_event(success, run_id)


def test_only_a_scheduled_refresh_that_succeeded_arrives() -> None:
    with dg.instance_for_test() as instance:
        _succeed(instance, "refresh")
        # Running the failed refresh again keeps its tags, so it counts.
        _succeed(instance, "retry", {PARENT_RUN_ID_TAG: "refresh"})
        _succeed(instance, "audit", {SCHEDULE_NAME_TAG: "touchpoints_audit_schedule"})
        _succeed(instance, "history", {BACKFILL_ID_TAG: "hist"})
        _succeed(instance, "repair", {RUN_KEY_TAG: f"{JOB}:x:repair"})
        by_hand = {SCHEDULE_NAME_TAG: "", SCHEDULED_EXECUTION_TIME_TAG: ""}
        _succeed(instance, "by_hand", by_hand)
        read = refreshes(instance)
        found = read([JOB], datetime.now(UTC) - timedelta(hours=1))
        other = read(["orders_load"], datetime.now(UTC) - timedelta(hours=1))

    assert [(each.job, each.scheduled) for each in found] == [(JOB, SCHEDULED)] * 2
    assert not other


RULES = {
    "a": ModelRefresh(AtTime(time(6))),
    "b": ModelRefresh(AtTime(time(6))),
    "c": ModelRefresh(AtTime(time(2, 30), (1, 7))),
    "d": ModelRefresh(AfterLoads((JOB,))),
    "e": ModelRefresh(None, 30),
}


def _definitions() -> dg.Definitions:
    return dbt_build.build_definitions(True, rules=RULES, zone="America/New_York")


def test_each_time_of_day_has_one_schedule() -> None:
    found = [
        each
        for each in _definitions().schedules or []
        if isinstance(each, dg.ScheduleDefinition)
    ]
    assert {each.name: each.cron_schedule for each in found} == {
        "dbt_build_at_0600": "0 6 * * *",
        "dbt_build_at_0230_17": "30 2 * * 1,0",
    }
    for each in found:
        assert each.execution_timezone == "America/New_York"
        assert each.default_status is dg.DefaultScheduleStatus.RUNNING


@pytest.mark.parametrize(
    ("tags", "asks"),
    [
        (None, True),
        ({AFTER_LOADS: "orders_load"}, False),
        # It will be refused before it reads anything.
        ({**HISTORY_REFRESH}, True),
    ],
)
def test_a_waiting_build_answers_the_schedule(
    tags: dict[str, str] | None, asks: bool
) -> None:
    at = datetime(2026, 7, 4, 10, tzinfo=UTC)
    with dg.instance_for_test() as instance:
        if tags is not None:
            _ = instance.add_run(
                dg.DagsterRun(
                    job_name="dbt_build",
                    status=dg.DagsterRunStatus.NOT_STARTED,
                    tags=tags,
                )
            )
        schedule = _definitions().resolve_schedule_def("dbt_build_at_0600")
        context = dg.build_schedule_context(instance, scheduled_execution_time=at)
        requests = schedule.evaluate_tick(context).run_requests or []

    assert bool(requests) is asks
    for request in requests:
        assert request.tags[REFRESH_DUE] == at.isoformat()
