"""Per-table schedule routing, pruning weekly audits, Klaviyo flow_daily
chunking, and generalized per-table jobs for windowed sources (#339, #341, #342)."""

from datetime import UTC, datetime
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config import ClientConfig, Refresh

from analytics_ingestion.bigquery.source_declaration import SOURCE as BIGQUERY
from analytics_ingestion.kit.partitioned import Plan, partitioned_capture
from analytics_ingestion.kit.reads import Reads, Slots, prunes
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.shopify.source_declaration import SOURCES as SHOPIFY_SOURCES
from tests.client_files import client
from tests.duckdb_reads import coverage
from tests.source_environment import write_settings
from tests.test_partitioned import (
    EVENTS,
    FIRST,
    JOB,
    NAME,
    TABLES,
    Recorder,
    run,
    ticked,
)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    for name, value in write_settings(tmp_path).items():
        monkeypatch.setenv(name, value)


def _schedules(defs: dg.Definitions) -> dict[str, dg.ScheduleDefinition]:
    return {
        s.name: s for s in defs.schedules or [] if isinstance(s, dg.ScheduleDefinition)
    }


def _config(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> ClientConfig:
    return client(
        monkeypatch,
        tmp_path,
        "sources:\n  roster: {history_start: 2026-07-01}\n",
        zone="America/New_York",
    )


@pytest.mark.usefixtures("env")
def test_daily_windowed_table_skips_hourly_refresh_and_holds_back_coverage(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A windowed table on the daily slot sits out sub-daily refreshes, runs on
    the daily audit, and holds coverage back until it loads (#341)."""
    recorder = Recorder(TABLES)
    source = WindowedSource(NAME, recorder.tables, recorder.read)
    plan = Plan(
        FIRST,
        JOB,
        Refresh("hourly"),
        slots=Slots(daily=frozenset({"others"})),
    )
    defs = partitioned_capture(
        _config(monkeypatch, tmp_path), write_settings(tmp_path), source, plan
    )
    schedules = _schedules(defs)
    at = datetime(2026, 7, 2, 15, tzinfo=UTC)

    refresh_req = ticked(schedules["fake_refresh_schedule"], at)
    assert refresh_req.asset_selection == [EVENTS]
    daily_req = ticked(schedules["fake_daily_audit_schedule"], at)
    assert daily_req.asset_selection is None

    # Loading only ``events`` on day 1 must not publish coverage while
    # ``others`` has not loaded day 1.
    db = tmp_path / f"state/{NAME}/local/{NAME}.duckdb"
    with dg.instance_for_test() as instance:
        run(defs, instance, ("2026-07-01", "2026-07-01"), [EVENTS])
        assert coverage(db) == {}
        run(defs, instance, ("2026-07-01", "2026-07-01"))
        assert NAME in coverage(db)


def test_shopify_discounts_and_bigquery_declarations() -> None:
    discounts = next(s for s in SHOPIFY_SOURCES if s.name == "shopify_discounts")
    assert discounts.reads == (
        Reads(frozenset({"discount_codes"}), "daily"),
        Reads(prunes, "weekly"),
    )
    assert BIGQUERY.job_per_table is True
    assert BIGQUERY.reads == (Reads(prunes, "weekly"),)
