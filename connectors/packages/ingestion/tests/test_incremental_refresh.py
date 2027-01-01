"""The reference Dagster consumer's incremental refresh: a day's first tick
reads in full, and each later one reads the windowed tables on from the last
read of today."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import pytest
from analytics_client_config import Refresh
from analytics_client_config.run_tags import READ_FROM
from dagster._core.storage.tags import (
    BACKFILL_ID_TAG,
    PARENT_RUN_ID_TAG,
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

from analytics_ingestion.kit.incremental import live_refresh, retry_from
from analytics_ingestion.kit.partitioned_schedules import RANGE_END, RANGE_START
from analytics_ingestion.kit.windowed import Table
from tests.dagster_runs import turn_on_refresh
from tests.source_environment import write_settings
from tests.test_partitioned import (
    EVENTS,
    NAME,
    OTHERS,
    TABLES,
    Recorder,
    definitions,
    run,
)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    for name, value in write_settings(tmp_path).items():
        monkeypatch.setenv(name, value)


CHANGES = Table("changes", ("day",), "at", "Fake changes.")
PRUNING = Table("ids", ("day",), None, "Every fake key.", prunes="changes")
CHANGED = dg.AssetKey(["raw", NAME, "changes"])


ZONE = ZoneInfo("America/New_York")


def test_only_a_live_refresh_can_extend_a_refused_read() -> None:
    start = datetime(2026, 2, 5, 1, tzinfo=UTC)
    hour = timedelta(hours=1)
    first = start - timedelta(days=3)
    tags = {
        SCHEDULE_NAME_TAG: "orders_refresh_schedule",
        SCHEDULED_EXECUTION_TIME_TAG: start.isoformat(),
    }
    assert live_refresh(tags)
    for minutes in (15, 60, 61, 180, 720, 1439):
        end = start + timedelta(minutes=minutes)
        expected = start - hour if minutes <= 60 else end - timedelta(days=1)
        assert retry_from((start, end), first) == expected
    assert retry_from((start, start + 24 * hour), first) is None
    assert retry_from((start, start + 30 * hour), first) is None
    # Neither a short overlap nor a 24-hour read can cross local midnight
    # on the first day of configured history.
    floor = datetime(2026, 3, 8, tzinfo=ZONE)
    began = floor.astimezone(UTC)
    for hours in (1, 4):
        assert (
            retry_from((began + timedelta(minutes=15), began + hours * hour), floor)
            == began
        )
        assert retry_from((began, began + hours * hour), floor) is None
    for other in (
        {},
        {SCHEDULE_NAME_TAG: "orders_refresh_schedule"},
        tags | {SCHEDULE_NAME_TAG: "orders_daily_audit_schedule"},
        tags | {BACKFILL_ID_TAG: "backfill"},
        tags | {PARENT_RUN_ID_TAG: "parent"},
        tags | {RUN_KEY_TAG: "run:repair"},
    ):
        assert not live_refresh(other)


def today() -> str:
    return datetime.now(ZONE).date().isoformat()


def windows(request: dg.RunRequest) -> dict[str, str]:
    """The tags of ``request`` that choose what its run reads."""
    chosen = (RANGE_START, RANGE_END, READ_FROM)
    return {name: str(value) for name, value in request.tags.items() if name in chosen}


def refreshed(
    defs: dg.Definitions,
    instance: dg.DagsterInstance,
    name: str = "fake_refresh_schedule",
) -> dg.RunRequest:
    schedule = defs.resolve_schedule_def(name)
    assert isinstance(schedule, dg.ScheduleDefinition)
    now = datetime.now(UTC) + timedelta(minutes=1)
    with dg.build_schedule_context(
        instance=instance, scheduled_execution_time=now
    ) as context:
        turn_on_refresh(instance, schedule)
        [request] = schedule.evaluate_tick(context).run_requests or []
    return request


@pytest.mark.usefixtures("env")
def test_an_incremental_refresh_reads_in_full_while_a_windowed_table_missed_today(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    defs = definitions(
        monkeypatch,
        tmp_path,
        Recorder((*TABLES, CHANGES, PRUNING), incremental=True),
        Refresh("every_5_minutes"),
    )
    with dg.instance_for_test() as instance:
        assert run(defs, instance, (today(), today()), [EVENTS, OTHERS]).success
        # CHANGED has not materialized today yet, so refresh omits READ_FROM.
        missing = refreshed(defs, instance)
        assert missing.asset_selection == [EVENTS, OTHERS, CHANGED]
        assert READ_FROM not in missing.tags
        assert run(defs, instance, (today(), today()), [CHANGED]).success
        # Snapshots do not block narrow incremental refreshes once all windowed
        # tables have read today.
        ready = refreshed(defs, instance)
        assert ready.asset_selection == [EVENTS, OTHERS, CHANGED]
        assert READ_FROM in ready.tags
