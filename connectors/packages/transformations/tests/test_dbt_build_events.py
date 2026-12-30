"""Only a new success or history end asks for a build; editing a run does not."""

import time
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import cast

import dagster as dg
import pytest
from analytics_client_config.run_tags import AFTER_LOADS, HISTORY_REFRESH

# Backfills, events and the stored run table are internal; the sensor reads them.
from dagster._core.events import DagsterEvent, DagsterEventType
from dagster._core.execution.backfill import BulkActionStatus
from dagster._core.storage.runs import SqlRunStorage
from dagster._core.storage.runs.schema import RunsTable

from analytics_transformations import dbt_trigger, history_refresh
from analytics_transformations.defs import dbt_build
from tests.build_runs import (
    add_load,
    add_untimed_load,
    cursor_before,
    ended_backfill,
)

REFRESH = {AFTER_LOADS: "orders_load", **HISTORY_REFRESH}


class Sensor:
    """The sensor over one instance, ticking from its own last cursor."""

    def __init__(self, instance: dg.DagsterInstance, *, refresh: bool = True) -> None:
        self.instance = instance
        self.cursor = cursor_before()
        definitions = dbt_build.build_definitions(
            True, full_refresh_after_history=refresh
        )
        self.sensor = definitions.resolve_sensor_def(dbt_build.SENSOR_NAME)
        self.keys: set[str] = set()

    def tick(self) -> dg.RunRequest | None:
        context = dg.build_sensor_context(instance=self.instance, cursor=self.cursor)
        result = self.sensor.evaluate_tick(context)
        assert result.cursor is not None
        self.cursor = result.cursor
        requests = result.run_requests or []
        if not requests:
            return None
        [request] = requests
        # Dagster launches a run key once, so a used one loses the build.
        assert request.run_key is not None and request.run_key not in self.keys
        self.keys.add(request.run_key)
        return request

    def end_history(self, key: str, status: BulkActionStatus | None = None) -> None:
        ended = ended_backfill(
            time.time() - 60,
            time.time(),
            status=status or BulkActionStatus.COMPLETED_SUCCESS,
        )
        self.instance.add_backfill(ended._replace(backfill_id=key))

    def edit(self, run_id: str) -> None:
        self.instance.add_run_tags(run_id, {"note": str(time.time())})


def _refreshes(request: dg.RunRequest | None) -> bool:
    return request is not None and HISTORY_REFRESH.items() <= request.tags.items()


@pytest.mark.parametrize("outcome", ["RUN_SUCCESS", "RUN_FAILURE", "RUN_CANCELED"])
def test_editing_a_built_load_asks_for_nothing_and_uses_no_key(outcome: str) -> None:
    with dg.instance_for_test() as instance:
        sensor = Sensor(instance)
        add_load(instance, "a", "hist")
        sensor.end_history("hist")
        assert _refreshes(sensor.tick())
        built = dg.DagsterRun(
            job_name="dbt_build",
            run_id="built",
            tags=REFRESH,
            status=dg.DagsterRunStatus.STARTED,
        )
        _ = instance.add_run(built)
        event = DagsterEvent(DagsterEventType[outcome].value, "dbt_build")
        instance.report_dagster_event(event, "built")
        for _ in range(2):
            sensor.edit("a")
            assert sensor.tick() is None
        # Each new success or history still gets its own unused key.
        add_load(instance, "b", None, "other_load")
        sensor.edit("a")
        ordinary = sensor.tick()
        assert ordinary is not None and not _refreshes(ordinary)
        assert ordinary.tags[AFTER_LOADS] == "other_load"
        add_load(instance, "c", "second")
        sensor.end_history("second")
        sensor.edit("a")
        assert _refreshes(sensor.tick())
        # Dagster may retry a run after its history load has ended.
        add_load(instance, "late", "hist")
        sensor.edit("a")
        late = sensor.tick()
        assert _refreshes(late)
        assert late is not None and late.run_key == "dbt_build:history:run:late"
        sensor.edit("late")
        assert sensor.tick() is None


@pytest.mark.parametrize("status", [None, BulkActionStatus.CANCELED])
def test_a_later_load_is_built_after_an_edit_without_the_setting(
    status: BulkActionStatus | None,
) -> None:
    with dg.instance_for_test() as instance:
        sensor = Sensor(instance, refresh=False)
        add_load(instance, "a", None)
        assert sensor.tick() is not None
        add_load(instance, "b", None)
        sensor.edit("a")
        request = sensor.tick()
        assert request is not None and request.run_key == "dbt_build:b"
        add_load(instance, "c", "partial")
        sensor.end_history("partial", status)
        sensor.edit("a")
        request = sensor.tick()
        assert request is not None and not _refreshes(request)


def test_a_load_with_no_success_time_never_refreshes_or_takes_a_new_key() -> None:
    with dg.instance_for_test() as instance:
        sensor = Sensor(instance)
        add_untimed_load(instance, "unknown", "hist")
        sensor.end_history("hist")
        assert _refreshes(sensor.tick())
        sensor.edit("unknown")
        request = sensor.tick()
        assert request is not None and not _refreshes(request)
        assert request.run_key == "dbt_build:unknown"
        add_load(instance, "b", None)
        sensor.edit("unknown")
        request = sensor.tick()
        assert request is not None and request.run_key == "dbt_build:b"


def test_a_history_end_names_the_build_before_a_load_with_no_time() -> None:
    now = datetime.now(UTC)
    unknown = dbt_trigger.Run(
        "unknown", "__ASSET_JOB", "ingestion", now, {}, timed=False
    )
    ended = dbt_trigger.EndedBackfill("hist", now, ("orders_load",))
    activity = dbt_trigger.Activity(frozenset(), (ended,), now)
    before = (now - timedelta(minutes=1)).isoformat()
    decision = dbt_trigger.decide([unknown], before, False, activity)
    assert isinstance(decision.request, dg.RunRequest)
    assert str(decision.request.run_key).startswith("dbt_build:backfill:hist:")


def test_the_success_event_stands_in_for_a_missing_end() -> None:
    with dg.instance_for_test() as instance:
        add_load(instance, "a", None)
        storage = cast(SqlRunStorage, instance.run_storage)
        with storage.connect() as connection:
            _ = connection.execute(RunsTable.update().values(end_time=None))
        [record] = instance.get_run_records()
        assert record.end_time is None
        sensor = Sensor(instance)
        request = sensor.tick()
        assert request is not None and request.run_key == "dbt_build:a"
        sensor.edit("a")
        assert sensor.tick() is None


def _config(ref: object) -> Mapping[str, object]:
    return {"ops": {"build_dbt_project": {"config": {"ref": ref}}}}


def test_a_waiting_publication_does_not_consume_pending_loads() -> None:
    with dg.instance_for_test() as instance:
        sensor = Sensor(instance)
        add_load(instance, "orders", None)
        _ = instance.add_run(
            dg.DagsterRun(
                job_name=dbt_trigger.JOB_NAME,
                tags={"analytics/dbt-scope": "changes"},
                status=dg.DagsterRunStatus.NOT_STARTED,
            )
        )
        assert sensor.tick() is not None


REFUSED = [
    dg.DagsterRun(
        job_name=dbt_trigger.JOB_NAME,
        tags=REFRESH,
        root_run_id="first",
        parent_run_id="first",
    ),
    dg.DagsterRun(
        job_name=dbt_trigger.JOB_NAME,
        tags={**REFRESH, "dagster/parent_run_id": "first"},
    ),
    dg.DagsterRun(
        job_name=dbt_trigger.JOB_NAME, tags=REFRESH, run_config=_config("published")
    ),
    dg.DagsterRun(
        job_name=dbt_trigger.JOB_NAME, tags=REFRESH, run_config={"ops": "nonsense"}
    ),
    dg.DagsterRun(job_name=dbt_trigger.JOB_NAME, tags=HISTORY_REFRESH),
]


@pytest.mark.parametrize("refused", REFUSED)
@pytest.mark.parametrize("history", [True, False])
@pytest.mark.parametrize("eligible", [True, False])
def test_a_waiting_run_that_will_be_refused_covers_no_loads(
    refused: dg.DagsterRun, history: bool, eligible: bool
) -> None:
    with dg.instance_for_test() as instance:
        sensor = Sensor(instance)
        add_load(instance, "a", "hist" if history else None)
        if history:
            sensor.end_history("hist")
        waiting = [refused.with_status(dg.DagsterRunStatus.NOT_STARTED)]
        if eligible:
            waiting.insert(
                0,
                dg.DagsterRun(
                    job_name=dbt_trigger.JOB_NAME,
                    tags=REFRESH,
                    run_config=_config(None),
                    status=dg.DagsterRunStatus.NOT_STARTED,
                ),
            )
        for run in waiting:
            _ = instance.add_run(run)
        request = sensor.tick()
        if eligible:
            assert request is None
        else:
            assert request is not None and _refreshes(request) == history


def test_the_operation_refuses_what_the_sensor_does_not_count() -> None:
    assert not any(
        history_refresh.startable(run, None)
        for run in (REFUSED[0], REFUSED[1], REFUSED[4])
    )
