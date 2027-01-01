"""``raw_upgrade`` and the sensor that starts it after an upgrade (ADR 0074)."""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import cast

import dagster as dg
import dlt
import pytest
from analytics_client_config.run_tags import (
    EXCLUSIVE_RESOURCE,
    FINGERPRINT_TAG,
    STARTABLE,
    WORK_LANE,
)

from analytics_ingestion.declared_columns import DECLARED
from analytics_ingestion.defs import raw_upgrade as module
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.writes import open_writes
from analytics_ingestion.source_data import owned
from tests.dagster_runs import report
from tests.duckdb_reads import raw_rows
from tests.source_environment import write_environment

ORDERS = "sources:\n  shopify_orders:\n    history_start: 2026-01-01\n"
TWO = ORDERS + "  klaviyo:\n    history_start: 2026-01-01\n"
_IMPACT = "  impact_radius:\n    history_start: 2026-01-01\n"
SUCCESS = dg.DagsterRunStatus.SUCCESS
FAILURE = dg.DagsterRunStatus.FAILURE
QUEUED = dg.DagsterRunStatus.QUEUED
OLDER = {"shop_id", "order_id"}


def _environment(
    root: Path, monkeypatch: pytest.MonkeyPatch, body: str = ORDERS
) -> dict[str, str]:
    env = write_environment(monkeypatch, root, body)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    return env


def _older_orders(env: Mapping[str, str]) -> Path:
    """Load ``orders`` with two of its declared columns, as an older release
    would have; the local DuckDB file."""
    where = target(env, "shopify_orders")
    hints = DECLARED["shopify_orders"]["orders"]
    rows = dlt.resource(
        [{"shop_id": "s", "order_id": "o"}],
        name="orders",
        columns={name: hints[name] for name in OLDER},
    )
    _ = open_writes(where.pipeline(where.source, "raw_shopify_orders")).run(rows)
    return where.duckdb_path


def _orders_columns(database: Path) -> set[str]:
    rows = raw_rows(
        database,
        "select column_name from information_schema.columns "
        "where table_schema = 'raw_shopify_orders' and table_name = 'orders'",
    )
    return {str(name) for (name,) in rows}


def _execute(
    source: str,
    tags: Mapping[str, str],
    instance: dg.DagsterInstance | None = None,
) -> dg.ExecuteInProcessResult:
    if instance is None:
        with dg.instance_for_test() as fresh:
            return _execute(source, tags, fresh)
    return module.job.execute_in_process(
        run_config={"ops": {module.OP_NAME: {"config": {"source": source}}}},
        instance=instance,
        tags=dict(tags),
        raise_on_error=False,
    )


def _resource(env: Mapping[str, str], source: str) -> dict[str, str]:
    what = owned(env, source)
    assert what is not None
    return {EXCLUSIVE_RESOURCE: what.resource}


def _failure(result: dg.ExecuteInProcessResult) -> str:
    assert not result.success
    failure = next(e for e in result.all_events if e.event_type_value == "STEP_FAILURE")
    return str(failure.step_failure_data.error)


def _added(result: dg.ExecuteInProcessResult) -> dict[str, list[str]]:
    return cast(dict[str, list[str]], report(result)["added"])


def test_an_older_table_gets_the_declared_columns(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    env = _environment(tmp_path, monkeypatch)
    database = _older_orders(env)

    result = _execute("shopify_orders", _resource(env, "shopify_orders"))

    assert result.success
    declared = set(DECLARED["shopify_orders"]["orders"])
    assert set(_added(result)["orders"]) == declared - OLDER
    assert "retail_location_id" in _orders_columns(database)


def test_a_source_never_loaded_gets_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    env = _environment(tmp_path, monkeypatch)

    result = _execute("shopify_orders", _resource(env, "shopify_orders"))

    assert result.success
    assert report(result)["added"] == {}
    assert not target(env, "shopify_orders").duckdb_path.exists()


def test_run_refuses_unlisted_and_stepless_sources(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    env = _environment(tmp_path, monkeypatch, ORDERS + _IMPACT)
    database = _older_orders(env)

    assert "client.yaml doesn't turn klaviyo on" in _failure(
        _execute("klaviyo", {EXCLUSIVE_RESOURCE: "klaviyo"})
    )
    assert "impact_radius declares no columns" in _failure(
        _execute("impact_radius", _resource(env, "impact_radius"))
    )
    assert _orders_columns(database) == OLDER | {
        "_dlt_load_id",
        "_dlt_id",
    }


def test_an_untagged_run_takes_its_sources_tag_or_waits_for_its_load(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    env = _environment(tmp_path, monkeypatch)
    database = _older_orders(env)
    with dg.instance_for_test() as instance:
        load = dg.DagsterRun(
            "shopify_orders_load", "load", tags={EXCLUSIVE_RESOURCE: "shopify-orders"}
        )
        _ = instance.add_run(load.with_status(dg.DagsterRunStatus.STARTED))
        refused = _execute("shopify_orders", {}, instance)
        assert "run load" in _failure(refused)
        assert "retail_location_id" not in _orders_columns(database)

        instance.report_run_canceled(instance.get_run_by_id("load") or load)
        result = _execute("shopify_orders", {EXCLUSIVE_RESOURCE: "klaviyo"}, instance)
        held = instance.get_run_by_id(result.run_id)

    assert result.success
    assert held is not None and held.tags[EXCLUSIVE_RESOURCE] == "shopify-orders"
    assert "retail_location_id" in _orders_columns(database)


def test_a_run_queued_for_other_work_changes_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    env = _environment(tmp_path, monkeypatch)
    database = _older_orders(env)
    tags = _resource(env, "shopify_orders")
    stale = {**tags, FINGERPRINT_TAG: "shopify_orders:stale"}
    current = module.fingerprint("shopify_orders")

    message = _failure(_execute("shopify_orders", stale))

    assert "changed since this run was asked for" in message
    assert "retail_location_id" not in _orders_columns(database)
    asked = {**tags, FINGERPRINT_TAG: f"shopify_orders:{current}"}
    assert _execute("shopify_orders", asked).success


def test_job_never_retries_runs_in_work_lane_and_is_not_startable() -> None:
    assert WORK_LANE.items() <= module.job.tags.items()
    assert module.job.tags["dagster/max_retries"] == "0"
    assert module.job.tags["dagster/max_runtime"] == str(module.MAX_SECONDS)
    assert not (STARTABLE.keys() & module.job.tags.keys())
    assert EXCLUSIVE_RESOURCE not in module.job.tags


# The sensor's decision, from fingerprints, its cursor and earlier runs.

FPS = {"shopify_orders": "aaa", "klaviyo": "bbb"}


def _requested(decision: module.Decision) -> dict[str, str | None]:
    return {
        request.tags[FINGERPRINT_TAG].split(":")[0]: request.run_key
        for request in decision.requests
    }


def test_a_failed_run_is_retried_up_to_three_times() -> None:
    once = module.decide(FPS, {"klaviyo": "bbb"}, {"shopify_orders:aaa": [FAILURE]})
    assert _requested(once) == {"shopify_orders": "shopify_orders:aaa:2"}

    thrice = {"shopify_orders:aaa": [FAILURE, FAILURE, FAILURE]}
    assert module.decide(FPS, {"klaviyo": "bbb"}, thrice).requests == []


def test_a_waiting_run_is_left_to_finish() -> None:
    decision = module.decide(FPS, {"klaviyo": "bbb"}, {"shopify_orders:aaa": [QUEUED]})

    assert decision.requests == []
    assert decision.cursor == {"klaviyo": "bbb"}


# The sensor as Dagster runs it.


def test_fixture_stack_launches_no_warehouse_upgrades(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = _environment(tmp_path, monkeypatch, TWO)
    monkeypatch.setenv("ANALYTICS_ENVIRONMENT", "ci")
    sensor = module.defs().resolve_sensor_def(module.SENSOR_NAME)
    with dg.instance_for_test() as instance:
        result = sensor.evaluate_tick(dg.build_sensor_context(instance=instance))
    assert not result.run_requests
    assert "fixture" in (result.skip_message or "")


def test_a_successful_run_stops_the_sensor_asking(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = _environment(tmp_path, monkeypatch)
    sensor = module.defs().resolve_sensor_def(module.SENSOR_NAME)

    with dg.instance_for_test() as instance:
        first = sensor.evaluate_tick(dg.build_sensor_context(instance=instance))
        [request] = first.run_requests or []
        _ = instance.add_run(
            dg.DagsterRun(
                job_name=module.JOB_NAME,
                run_id="upgraded-orders",
                status=SUCCESS,
                tags=dict(request.tags),
            )
        )
        after = sensor.evaluate_tick(
            dg.build_sensor_context(instance=instance, cursor=first.cursor)
        )

    assert list(after.run_requests or []) == []
    recorded = cast(dict[str, str], json.loads(after.cursor or "{}"))
    assert set(recorded) == {"shopify_orders"}
