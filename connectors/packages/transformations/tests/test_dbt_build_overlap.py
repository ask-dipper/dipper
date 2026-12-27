"""Several schedules change the same project. Do not build between them."""

import time
from datetime import UTC, datetime, timedelta

import dagster as dg
import pytest
from analytics_client_config.run_tags import AFTER_LOADS, HISTORY_REFRESH, LOADS_RAW

# An actual run gets its origin, schedule tags and timestamps from Dagster.
from dagster._core.events import DagsterEvent, DagsterEventType
from dagster._core.execution.backfill import BulkActionStatus, PartitionBackfill
from dagster._core.remote_origin import (
    GrpcServerCodeLocationOrigin,
    RemoteJobOrigin,
    RemoteRepositoryOrigin,
)
from dagster._core.storage.tags import SCHEDULE_NAME_TAG, SCHEDULED_EXECUTION_TIME_TAG

from analytics_transformations.defs import dbt_build

SCHEDULE = {
    SCHEDULE_NAME_TAG: "refresh",
    SCHEDULED_EXECUTION_TIME_TAG: "2026-12-01T12:00:00+00:00",
}
SCHEDULED = {**SCHEDULE, **LOADS_RAW}


def _start(
    instance: dg.DagsterInstance,
    job: str,
    tags: dict[str, str],
    location: str = "ingestion",
) -> None:
    code = GrpcServerCodeLocationOrigin(
        host=location, port=4000, location_name=location
    )
    origin = RemoteJobOrigin(RemoteRepositoryOrigin(code, "__repository__"), job)
    run = dg.DagsterRun(
        job_name=job,
        run_id=job,
        remote_job_origin=origin,
        status=dg.DagsterRunStatus.NOT_STARTED,
        tags=tags,
    )
    _ = instance.add_run(run)
    instance.report_dagster_event(
        DagsterEvent(DagsterEventType.RUN_START.value, job), job
    )


def _end(instance: dg.DagsterInstance, job: str, status: DagsterEventType) -> None:
    instance.report_dagster_event(DagsterEvent(status.value, job), job)


def _tick(
    instance: dg.DagsterInstance, cursor: str, *, refresh: bool = False
) -> tuple[list[dg.RunRequest], str]:
    context = dg.build_sensor_context(instance=instance, cursor=cursor)
    definitions = dbt_build.build_definitions(True, full_refresh_after_history=refresh)
    sensor = definitions.resolve_sensor_def(dbt_build.SENSOR_NAME)
    result = sensor.evaluate_tick(context)
    assert result.cursor is not None
    return list(result.run_requests or []), result.cursor


def _cursor() -> str:
    return (datetime.now(UTC) - timedelta(minutes=1)).isoformat()


@pytest.mark.parametrize("refresh", [True, False])
@pytest.mark.parametrize("success", [True, False])
def test_the_next_tick_builds_once_even_if_the_other_schedule_fails(
    success: bool,
    refresh: bool,
) -> None:
    with dg.instance_for_test() as instance:
        cursor = _cursor()
        _start(instance, "orders", SCHEDULED)
        _start(instance, "refunds", {**SCHEDULED, SCHEDULE_NAME_TAG: "other"})
        _end(instance, "orders", DagsterEventType.RUN_SUCCESS)
        assert _tick(instance, cursor, refresh=refresh) == ([], cursor)
        # A second tick (or a restarted daemon) must still see the unbuilt load.
        assert _tick(instance, cursor, refresh=refresh) == ([], cursor)
        _end(
            instance,
            "refunds",
            DagsterEventType.RUN_SUCCESS if success else DagsterEventType.RUN_FAILURE,
        )
        requests, updated = _tick(instance, cursor, refresh=refresh)
        [request] = requests
        assert request.tags[AFTER_LOADS] == ("orders, refunds" if success else "orders")
        assert request.run_key == (
            "dbt_build:refunds" if success else "dbt_build:orders"
        )
        assert updated > cursor
        assert _tick(instance, updated, refresh=refresh)[0] == []


def test_completed_history_during_a_hold_requires_its_own_refresh() -> None:
    with dg.instance_for_test() as instance:
        cursor = _cursor()
        _start(instance, "orders", SCHEDULED)
        _start(instance, "refunds", SCHEDULED)
        _end(instance, "orders", DagsterEventType.RUN_SUCCESS)
        assert _tick(instance, cursor, refresh=True) == ([], cursor)
        _ = instance.add_run(
            dg.DagsterRun(job_name="dbt_build", status=dg.DagsterRunStatus.NOT_STARTED)
        )
        for key, status in [
            ("completed", BulkActionStatus.COMPLETED_SUCCESS),
            ("canceled", BulkActionStatus.CANCELED),
        ]:
            _start(instance, key, {**LOADS_RAW, "dagster/backfill": key})
            _end(instance, key, DagsterEventType.RUN_SUCCESS)
            instance.add_backfill(
                PartitionBackfill(
                    backfill_id=key,
                    status=status,
                    from_failure=False,
                    tags={},
                    backfill_timestamp=time.time() - 60,
                    backfill_end_timestamp=time.time(),
                )
            )
        requests, updated = _tick(instance, cursor, refresh=True)
        [request] = requests
        assert HISTORY_REFRESH.items() <= request.tags.items()
        assert str(request.run_key).startswith("dbt_build:history:completed:")
        assert _tick(instance, updated, refresh=True)[0] == []


@pytest.mark.parametrize(
    ("other", "location"),
    [
        (dict(LOADS_RAW), "ingestion"),
        (SCHEDULE, "ingestion"),
        ({**SCHEDULED, "dagster/backfill": "history"}, "ingestion"),
        (SCHEDULED, "elsewhere"),
    ],
)
def test_unrelated_work_does_not_delay_a_build(
    other: dict[str, str], location: str
) -> None:
    with dg.instance_for_test() as instance:
        _start(instance, "orders", SCHEDULED)
        _start(instance, "other", other, location)
        _end(instance, "orders", DagsterEventType.RUN_SUCCESS)
        requests, _ = _tick(instance, _cursor())
        assert [r.run_key for r in requests] == ["dbt_build:orders"]


def test_a_manual_load_never_waits_for_a_schedule() -> None:
    with dg.instance_for_test() as instance:
        _start(instance, "orders", SCHEDULED)
        _start(instance, "manual", dict(LOADS_RAW))
        _end(instance, "manual", DagsterEventType.RUN_SUCCESS)
        requests, _ = _tick(instance, _cursor())
        assert [r.run_key for r in requests] == ["dbt_build:manual"]


def test_a_schedule_starting_after_the_success_does_not_delay_it() -> None:
    with dg.instance_for_test() as instance:
        _start(instance, "orders", SCHEDULED)
        _end(instance, "orders", DagsterEventType.RUN_SUCCESS)
        _start(instance, "later", SCHEDULED)
        requests, _ = _tick(instance, _cursor())
        assert [r.run_key for r in requests] == ["dbt_build:orders"]
