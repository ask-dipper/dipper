"""Central contract invariants on every registered schedule (ADR 0046, 0063, 0077)."""

from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config import FASTEST, LANES, TIMED, WEEKLY_AUDIT_SOURCES
from analytics_client_config.lanes import in_lane
from analytics_client_config.run_tags import (
    CADENCE_SETTING,
    CADENCES_ALLOWED,
    DAILY_AUDIT_ROLE,
    REFRESH_ROLE,
    SCHEDULE_ROLE,
    TIME_SETTING,
    WEEKLY_AUDIT_ROLE,
)

from analytics_ingestion.client import client_config
from analytics_ingestion.defs.sources import source_options
from analytics_ingestion.registry import default_registry
from tests.test_contract import CONNECTIONS
from tests.test_definitions import load_all_definitions

VALID_ROLES = frozenset({REFRESH_ROLE, DAILY_AUDIT_ROLE, WEEKLY_AUDIT_ROLE})


def _listing(source: str) -> str:
    # A Google Sheets tab without a schedule of its own inherits its
    # connection's, and its tags name that setting (ADR 0081).
    if source in CONNECTIONS:
        return f"{source}.{CONNECTIONS[source]}"
    return source


def _check_refresh_schedules(refreshes: list[dg.ScheduleDefinition]) -> None:
    expected = {
        f"sources.{_listing(source)}.schedule.refresh": " ".join(in_lane(lane))
        for source, lane in LANES.items()
    }
    found: dict[str, str] = {}
    for schedule in refreshes:
        tags = schedule.tags or {}
        assert CADENCE_SETTING in tags, schedule.name
        assert CADENCES_ALLOWED in tags, schedule.name
        assert TIME_SETTING in tags, schedule.name
        assert tags[TIME_SETTING] == tags[CADENCE_SETTING].replace(".refresh", ".at")
        found[tags[CADENCE_SETTING]] = tags[CADENCES_ALLOWED]
    assert found == expected


def _expected_weekly() -> set[str]:
    config = client_config()
    weekly: set[str] = set()
    for name, declaration in default_registry().declarations.items():
        rules = declaration.reads
        if callable(rules):
            rules = rules(source_options(config, name, CONNECTIONS.get(name)))
        if any(rule.fastest == "weekly" or rule.weekly_days for rule in rules):
            weekly.add(name)
    return weekly


def _check_audit_schedules(
    loaded: dg.Definitions,
    refreshes: list[dg.ScheduleDefinition],
    audits: list[dg.ScheduleDefinition],
) -> None:
    refresh_by_job = {s.job_name: s for s in refreshes}
    daily_sources: set[str] = set()
    weekly_sources: set[str] = set()
    for schedule in audits:
        tags = schedule.tags or {}
        role = tags[SCHEDULE_ROLE]
        assert CADENCE_SETTING not in tags, schedule.name
        assert CADENCES_ALLOWED not in tags, schedule.name
        assert TIME_SETTING in tags, schedule.name
        paired = refresh_by_job[schedule.job_name]
        listing = (
            paired.tags[CADENCE_SETTING]
            .removeprefix("sources.")
            .removesuffix(".schedule.refresh")
        )
        source = listing.split(".")[0]
        slot = "daily" if role == DAILY_AUDIT_ROLE else "weekly"
        assert tags[TIME_SETTING] == f"sources.{listing}.schedule.audits.{slot}.at"
        if role == DAILY_AUDIT_ROLE:
            daily_sources.add(source)
        else:
            weekly_sources.add(source)

    expected_daily = {
        s.tags[CADENCE_SETTING].removeprefix("sources.").split(".")[0]
        for s in refreshes
        if (
            (src := s.tags[CADENCE_SETTING].removeprefix("sources.").split(".")[0])
            in LANES
            and FASTEST[LANES[src]] not in TIMED
            and loaded.resolve_job_def(s.job_name).partitions_def is not None
        )
    }
    assert daily_sources == expected_daily
    assert _expected_weekly() == WEEKLY_AUDIT_SOURCES
    assert weekly_sources == WEEKLY_AUDIT_SOURCES


def test_every_schedule_has_a_description_and_sources_have_valid_tags(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    loaded = load_all_definitions(monkeypatch, tmp_path)
    schedules = list(loaded.schedules or [])
    lake_jobs: set[str] = set()
    refreshes: list[dg.ScheduleDefinition] = []
    audits: list[dg.ScheduleDefinition] = []
    for schedule in schedules:
        assert isinstance(schedule, dg.ScheduleDefinition)
        assert (schedule.description or "").strip(), schedule.name
        tags = schedule.tags or {}
        role = tags.get(SCHEDULE_ROLE)
        if role is None:
            lake_jobs.add(schedule.job_name)
            continue
        assert role in VALID_ROLES, schedule.name
        if role == REFRESH_ROLE:
            refreshes.append(schedule)
        else:
            audits.append(schedule)

    assert lake_jobs == {
        "lake_backup",
        "lake_backup_freshness",
        "lake_compaction",
        "lake_maintenance",
    }
    _check_refresh_schedules(refreshes)
    _check_audit_schedules(loaded, refreshes, audits)
