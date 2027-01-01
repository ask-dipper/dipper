"""VeraCore in the reference Dagster consumer: each connection is one VeraCore
system, a source of its own with one asset per table."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config.run_tags import CADENCES_ALLOWED, READ_FROM
from dagster._core.storage.tags import SCHEDULE_NAME_TAG, SCHEDULED_EXECUTION_TIME_TAG

from analytics_ingestion.defs.sources import build_definitions
from analytics_ingestion.kit import incremental, load_record, partitioned
from tests.client_files import client
from tests.conftest import ThrottledAdapter
from tests.dagster_runs import tick
from tests.duckdb_reads import coverage, raw_file
from tests.source_environment import SETTINGS, VERACORE_CONNECTION, write_settings
from tests.veracore_fakes import FakeVeraCore, package, rows

LISTED = """\
sources:
  veracore:
    a:
      history_start: 2026-01-01
    b:
      history_start: 2026-01-01
"""
DATED = ("orders", "warehouse_orders", "packages", "canceled_orders")
FIXTURE = SETTINGS[f"veracore_{VERACORE_CONNECTION}"]


def environment(tmp_path: Path) -> dict[str, str]:
    """Settings files for systems ``a`` and ``b``, which share a host."""
    return write_settings(
        tmp_path,
        {
            "veracore_a": {**FIXTURE, "system_id": "SYSTMA", "username": "user-a"},
            "veracore_b": {**FIXTURE, "system_id": "SYSTMB", "username": "user-b"},
        },
    )


def definitions(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, body: str = LISTED
) -> dg.Definitions:
    env = environment(tmp_path)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    return build_definitions(
        client(monkeypatch, tmp_path, body), env, sources=("veracore",)
    )


def key(connection: str, table: str) -> dg.AssetKey:
    return dg.AssetKey(["raw", "veracore", connection, table])


def run(loaded: dg.Definitions, connection: str) -> dg.ExecuteInProcessResult:
    """One day of connection ``connection``'s dated tables."""
    job = loaded.resolve_job_def(f"veracore_{connection}_load")
    with dg.instance_for_test() as instance:
        return job.execute_in_process(
            instance=instance,
            partition_key="2026-01-02",
            asset_selection=[key(connection, name) for name in DATED],
            raise_on_error=False,
        )


def test_each_connection_signs_in_as_its_own_user_and_loads_its_own_dataset(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    loaded = definitions(monkeypatch, tmp_path)

    assert run(loaded, "a").success
    assert run(loaded, "b").success

    assert [(login["userName"], login["systemId"]) for login in veracore.logins] == [
        ("user-a", "SYSTMA"),
        ("user-b", "SYSTMB"),
    ]
    for connection in ("a", "b"):
        assert rows(
            tmp_path,
            f"select pick_slip_id from raw_veracore_{connection}.packages",
            connection,
        ) == [("902",)]


def test_a_refused_sign_in_fails_only_that_connection(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.refused = {"SYSTMB"}
    # A refused sign-in fails at once rather than after the load's retries.
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=0))
    loaded = definitions(monkeypatch, tmp_path)

    failed = run(loaded, "b")
    assert not failed.success
    assert "VeraCore sign-in failed: Invalid login" in str(
        failed.get_step_failure_events()[0].event_specific_data
    )
    assert run(loaded, "a").success
    assert not raw_file(tmp_path, "veracore.b").exists()


def test_a_refresh_faster_than_daily_leaves_stock_and_reports_to_the_daily_audit(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    body = LISTED.replace(
        "a:\n      history_start: 2026-01-01",
        "a:\n      history_start: 2026-01-01\n"
        "      schedule: {refresh: every_5_minutes}",
    )
    loaded = definitions(monkeypatch, tmp_path, body)
    schedules = {
        timer.name: timer
        for timer in loaded.schedules or []
        if isinstance(timer, dg.ScheduleDefinition)
    }

    assert set(schedules) == {
        "veracore_a_refresh_schedule",
        "veracore_a_daily_audit_schedule",
    }
    refresh = schedules["veracore_a_refresh_schedule"]
    assert refresh.tags[CADENCES_ALLOWED] == (
        "every_5_minutes every_15_minutes every_30_minutes hourly daily weekly"
    )
    at = datetime(2026, 1, 5, 15, tzinfo=UTC)
    # VeraCore asks that stock be read once a day, after the day's orders,
    # and reports are slow: receipts wait for the audit with the snapshots.
    [live] = tick(refresh, at).requests
    assert live.asset_selection == [key("a", name) for name in DATED]
    [audit] = tick(schedules["veracore_a_daily_audit_schedule"], at).requests
    assert audit.asset_selection is None


def test_stock_reports_can_join_a_refresh_on_just_one_connection(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.reports.waits = []
    body = LISTED.replace(
        "history_start:", "schedule: {refresh: every_15_minutes}\n      history_start:"
    ).replace("a:\n", "a:\n      refresh_stock_reports: true\n")
    loaded = definitions(monkeypatch, tmp_path, body)
    at = datetime(2026, 1, 5, 15, tzinfo=UTC)
    stock = ("inventory_balances", "backorders_detail")
    timers = {
        timer.name: timer
        for timer in loaded.schedules or []
        if isinstance(timer, dg.ScheduleDefinition)
    }
    refresh = timers["veracore_a_refresh_schedule"]
    [live] = tick(refresh, at).requests
    [other] = tick(timers["veracore_b_refresh_schedule"], at).requests
    [audit] = tick(timers["veracore_a_daily_audit_schedule"], at).requests
    assert set(live.asset_selection or ()) == {
        key("a", name) for name in (*DATED, *stock)
    }
    assert other.asset_selection == [key("b", name) for name in DATED]
    assert audit.asset_selection is None
    assert all(name in (refresh.description or "") for name in stock)
    with dg.instance_for_test() as instance:
        result = loaded.resolve_job_def("veracore_a_load").execute_in_process(
            instance=instance, asset_selection=live.asset_selection, tags=live.tags
        )
        assert result.success
        for name in stock:
            event = instance.get_latest_materialization_event(key("a", name))
            assert event and event.asset_materialization
            assert event.asset_materialization.partition is None
            assert event.asset_materialization.metadata["dagster/row_count"].value == 1
    assert sorted(str(report["reportName"]) for report in api.reports.asked) == [
        "Backorders Detail",
        "Inventory (By Warehouse)",
    ]
    assert not coverage(raw_file(tmp_path, "veracore.a"))


def test_a_refresh_confirms_a_quiet_period_without_widening_other_tables(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors["api/Orders"] = [
        None,
        (
            404,
            (
                '{"Error":"Unable to retrieve any orders '
                'for the provided parameters: Status = All"}'
            ),
        ),
    ]
    at = datetime(2026, 1, 2, 16, tzinfo=UTC)

    class Frozen(datetime):
        @classmethod
        def now(cls, tz: object = None) -> datetime:
            assert tz is UTC
            return at

    monkeypatch.setattr(partitioned, "datetime", Frozen)
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=0))
    listed = LISTED.replace("a:\n", "a:\n      schedule: {refresh: hourly}\n")
    job = definitions(monkeypatch, tmp_path, listed).resolve_job_def("veracore_a_load")
    start = at - timedelta(hours=3)
    with dg.instance_for_test() as instance:
        result = job.execute_in_process(
            instance=instance,
            partition_key="2026-01-02",
            asset_selection=[key("a", name) for name in DATED],
            tags={
                SCHEDULE_NAME_TAG: "veracore_a_refresh_schedule",
                SCHEDULED_EXECUTION_TIME_TAG: at.isoformat(),
                READ_FROM: start.isoformat(),
            },
            raise_on_error=False,
        )
        assert result.success
        event = instance.get_latest_materialization_event(key("a", "orders"))
        assert event and event.asset_materialization
        facts = event.asset_materialization.metadata
        assert facts["window_start"].value == start.isoformat()
        assert facts["window_end"].value == at.isoformat()
        assert facts["overlap_start"].value == (at - timedelta(days=1)).isoformat()
        assert facts["dagster/row_count"].value == 2
        assert facts["overlap_keys"].value == 1
        assert facts["snapshot_keys"].value == 1
        assert "window_keys" not in facts
        assert instance.get_materialized_partitions(key("a", "orders")) == {
            "2026-01-02"
        }
        packages = instance.get_latest_materialization_event(key("a", "packages"))
        assert packages and packages.asset_materialization
        assert "overlap_start" not in packages.asset_materialization.metadata

    waiting, first, cover = api.asked("api/Orders")
    assert waiting == {"request.status": "Unprocessed"}
    assert first["request.streamAssignedUTCStartDate"] == "2026-01-02T13:00:00"
    assert cover == first | {
        "request.streamAssignedUTCStartDate": "2026-01-01T16:00:00"
    }
    assert api.asked("api/GetPackages")[0]["request.startDate"] == "2026-01-02T13:00:00"
    assert len(api.logins) == 1


def test_a_refused_waiting_list_holds_boxes_until_the_next_complete_refresh(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=0))
    job = definitions(monkeypatch, tmp_path).resolve_job_def("veracore_a_load")
    at = datetime(2026, 1, 2, 23, tzinfo=UTC)
    tags = {
        SCHEDULE_NAME_TAG: "veracore_a_refresh_schedule",
        SCHEDULED_EXECUTION_TIME_TAG: at.isoformat(),
    }
    query = "select pick_slip_id from raw_veracore_a.packages order by 1"
    path = "api/Orders"
    with dg.instance_for_test() as instance:

        def refresh() -> dg.ExecuteInProcessResult:
            return job.execute_in_process(
                instance=instance,
                partition_key="2026-01-02",
                asset_selection=[key("a", name) for name in reversed(DATED)],
                tags=tags,
                raise_on_error=False,
            )

        assert refresh().success
        before = instance.get_latest_materialization_event(key("a", "packages"))
        assert before is not None
        assert rows(tmp_path, query, "a") == [("902",)]
        # The first refresh ran an hour before the next, so that one reads further.
        orders = key("a", "orders")
        record_of_days = load_record.open_record({})
        record_of_days.clear("veracore.a", tables=["orders"])
        hour_before = at - timedelta(hours=1)
        assert record_of_days.save_days(
            load_record.RawTable("veracore.a", "orders"),
            [load_record.DayRead(at.date(), hour_before, hour_before, "earlier")],
        )
        previous_pages = len(api.asked("api/GetPackages"))
        api.held["api/GetPackages"].append(package(8, "2026-01-02T14:00:00Z"))
        api.held[path][1]["CurrentOrderStatus"] = "Shipped"
        api.errors[path] = [
            (
                404,
                (
                    '{"Orders":[],"Error":"Unable to retrieve any orders '
                    'for the provided parameters: Status = Unprocessed. Private."}'
                ),
            )
        ]
        failed = refresh()
        assert not failed.success
        detail = str(failed.get_step_failure_events()[0].event_specific_data)
        assert "waiting" in detail and "packages" in detail and "Private" not in detail
        assert len(api.asked("api/GetPackages")) == previous_pages
        assert rows(tmp_path, query, "a") == [("902",)]
        assert rows(
            tmp_path,
            "select id, current_order_status from raw_veracore_a.orders order by 1",
            "a",
        ) == [("2", "Shipped"), ("9", "Unprocessed")]
        after = instance.get_latest_materialization_event(key("a", "packages"))
        assert after is not None and after.run_id == before.run_id
        saved = instance.get_latest_materialization_event(key("a", "warehouse_orders"))
        assert saved is not None and saved.run_id == failed.run_id
        assert not coverage(raw_file(tmp_path, "veracore.a"))
        record = instance.get_latest_materialization_event(orders)
        assert (
            record and record.run_id == failed.run_id and record.asset_materialization
        )
        facts = record.asset_materialization.metadata
        assert facts["current_list"].value == "unknown"
        assert facts["window_keys"].value == 1
        assert "snapshot_keys" not in facts and "shared_keys" not in facts
        assert facts["dagster/row_count"].value == 1
        assert facts["window_end"].value == "2026-01-03T00:00:00+00:00"
        # A later load of just the other tables can't publish for orders.
        assert (
            incremental.held_back_windowed(
                record_of_days, {orders: False}, "2026-01-02", at
            )
            is None
        )
        assert refresh().success
        read = incremental.day_reads(record_of_days, orders)["2026-01-02"]
        assert read.covers_through == datetime(2026, 1, 3, tzinfo=UTC)
        assert rows(tmp_path, query, "a") == [("902",), ("908",)]
        assert [q["request.status"] for q in api.asked(path)] == [
            "Unprocessed",
            "All",
        ] * 3
