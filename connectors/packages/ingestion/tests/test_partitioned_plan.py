"""Tests for per-source Plan options on partitioned_capture."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config import Refresh
from analytics_client_config.run_tags import API_BUDGET

from analytics_ingestion.kit.partitioned import Plan, partitioned_capture
from analytics_ingestion.kit.partitioned_schedules import RANGE_END, RANGE_START
from analytics_ingestion.kit.windowed import WindowedSource
from tests.client_files import client
from tests.duckdb_reads import coverage
from tests.test_partitioned import (
    EVENTS,
    FIRST,
    JOB,
    NAME,
    OTHERS,
    TABLES,
    Recorder,
    database,
    definitions,
    env,
    run,
    ticked,
)

__all__ = ["env"]


@pytest.mark.usefixtures("env")
def test_a_plan_can_set_days_per_run_and_api_budget(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    recorder = Recorder()
    recorder.days_per_run = 3
    recorder.api_budget = "shopifyql"
    defs = definitions(monkeypatch, tmp_path, recorder)
    job = defs.resolve_job_def(JOB)

    assert job.backfill_policy == dg.BackfillPolicy.multi_run(3)
    assert job.tags[API_BUDGET] == "shopifyql"

    with pytest.raises(ValueError, match="days_per_run"):
        Plan(date(2026, 7, 1), JOB, None, days_per_run=0)


@pytest.mark.usefixtures("env")
def test_weekly_refresh_overlaps_consecutive_ticks_without_gaps(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    defs = definitions(monkeypatch, tmp_path, Recorder(), Refresh("weekly"))
    schedule = defs.resolve_schedule_def("fake_refresh_schedule")
    assert isinstance(schedule, dg.ScheduleDefinition)

    first = ticked(schedule, datetime(2026, 7, 12, 15, tzinfo=UTC))
    second = ticked(schedule, datetime(2026, 7, 19, 15, tzinfo=UTC))

    assert (first.tags[RANGE_START], first.tags[RANGE_END]) == (
        "2026-07-05",
        "2026-07-12",
    )
    assert (second.tags[RANGE_START], second.tags[RANGE_END]) == (
        "2026-07-12",
        "2026-07-19",
    )


def _tick_at(
    schedule: dg.ScheduleDefinition, instance: dg.DagsterInstance, at: datetime
) -> dg.RunRequest:
    with dg.build_schedule_context(
        instance=instance, scheduled_execution_time=at
    ) as context:
        data = schedule.evaluate_tick(context)
    [request] = data.run_requests or []
    return request


def _spans_at(
    schedule: dg.ScheduleDefinition, instance: dg.DagsterInstance, at: datetime
) -> list[tuple[str, str]]:
    """The day ranges of every run one tick asks for, in order."""
    with dg.build_schedule_context(
        instance=instance, scheduled_execution_time=at
    ) as context:
        data = schedule.evaluate_tick(context)
    return [
        (request.tags[RANGE_START], request.tags[RANGE_END])
        for request in data.run_requests or []
    ]


def _utc_plan(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, at: datetime
) -> tuple[list[datetime], dg.Definitions, dg.ScheduleDefinition]:
    """Freeze partitioned clocks and build a 2-rerun / 7-per-run UTC test plan."""
    clock = [at]

    class Frozen(datetime):
        @classmethod
        def now(cls, tz: object = None) -> datetime:
            assert tz is UTC
            return clock[0]

    monkeypatch.setattr("analytics_ingestion.kit.partitioned.datetime", Frozen)
    config = client(
        monkeypatch,
        tmp_path,
        "sources:\n  roster: {history_start: 2026-07-01}\n",
        zone="UTC",
    )
    recorder = Recorder()
    source = WindowedSource(NAME, TABLES, recorder.read)
    defs = partitioned_capture(
        config,
        dict(os.environ),
        source,
        Plan(
            FIRST,
            JOB,
            Refresh("daily"),
            rerun_days=2,
            days_per_run=7,
        ),
    )
    schedule = defs.resolve_schedule_def("fake_refresh_schedule")
    assert isinstance(schedule, dg.ScheduleDefinition)
    return clock, defs, schedule


@pytest.mark.usefixtures("env")
def test_refresh_recovers_when_last_completed_day_immediately_precedes_recovery_window(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    clock, defs, schedule = _utc_plan(
        monkeypatch, tmp_path, datetime(2026, 7, 2, 10, tzinfo=UTC)
    )

    with dg.instance_for_test() as instance:
        assert run(defs, instance, ("2026-07-01", "2026-07-01")).success
        assert coverage(database(tmp_path)) == {
            NAME: datetime(2026, 7, 2, 0, tzinfo=UTC)
        }

        # July 1 immediately precedes the 7-day recovery window (July 2-8) on July 9,
        # so the tick must pull the start back to July 2 rather than July 7, and
        # a day later July 2 is still the first day never read.
        clock[0] = datetime(2026, 7, 9, 10, tzinfo=UTC)
        refresh = _tick_at(schedule, instance, clock[0])
        assert (refresh.tags[RANGE_START], refresh.tags[RANGE_END]) == (
            "2026-07-02",
            "2026-07-09",
        )
        beyond = _spans_at(schedule, instance, datetime(2026, 7, 10, 10, tzinfo=UTC))
        assert beyond == [("2026-07-02", "2026-07-07"), ("2026-07-08", "2026-07-10")]
        assert run(
            defs, instance, (refresh.tags[RANGE_START], refresh.tags[RANGE_END])
        ).success

    assert coverage(database(tmp_path)) == {NAME: datetime(2026, 7, 9, 10, tzinfo=UTC)}


@pytest.mark.usefixtures("env")
def test_partial_table_refresh_caps_coverage_at_unselected_tables_last_read(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    clock, defs, _ = _utc_plan(
        monkeypatch, tmp_path, datetime(2026, 7, 10, 9, tzinfo=UTC)
    )

    with dg.instance_for_test() as instance:
        assert run(defs, instance, ("2026-07-01", "2026-07-10")).success
        assert coverage(database(tmp_path)) == {
            NAME: datetime(2026, 7, 10, 9, tzinfo=UTC)
        }

        clock[0] = datetime(2026, 7, 10, 13, tzinfo=UTC)
        assert run(defs, instance, ("2026-07-10", "2026-07-10"), [EVENTS]).success
        assert coverage(database(tmp_path)) == {
            NAME: datetime(2026, 7, 10, 9, tzinfo=UTC)
        }

        assert run(defs, instance, ("2026-07-10", "2026-07-10"), [OTHERS]).success
        assert coverage(database(tmp_path)) == {
            NAME: datetime(2026, 7, 10, 13, tzinfo=UTC)
        }


@pytest.mark.usefixtures("env")
def test_refresh_recovers_missing_history_start_when_later_days_loaded(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    clock, defs, schedule = _utc_plan(
        monkeypatch, tmp_path, datetime(2026, 7, 5, 10, tzinfo=UTC)
    )

    with dg.instance_for_test() as instance:
        assert run(defs, instance, ("2026-07-02", "2026-07-04")).success
        assert coverage(database(tmp_path)) == {}

        refresh = _tick_at(schedule, instance, clock[0])
        assert (refresh.tags[RANGE_START], refresh.tags[RANGE_END]) == (
            "2026-07-01",
            "2026-07-05",
        )
        assert run(
            defs, instance, (refresh.tags[RANGE_START], refresh.tags[RANGE_END])
        ).success

    assert coverage(database(tmp_path)) == {NAME: datetime(2026, 7, 5, 10, tzinfo=UTC)}


@pytest.mark.usefixtures("env")
def test_refresh_recovers_missing_day_when_preceding_partition_is_partial(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    clock, defs, schedule = _utc_plan(
        monkeypatch, tmp_path, datetime(2026, 7, 1, 10, tzinfo=UTC)
    )

    with dg.instance_for_test() as instance:
        assert run(defs, instance, ("2026-07-01", "2026-07-01")).success
        assert coverage(database(tmp_path)) == {
            NAME: datetime(2026, 7, 1, 10, tzinfo=UTC)
        }

        # July 1, read in part before the missed days, is read again with
        # them, and on July 10 too: neither ages out.
        clock[0] = datetime(2026, 7, 9, 10, tzinfo=UTC)
        before_gap = _spans_at(schedule, instance, clock[0])
        assert before_gap == [
            ("2026-07-01", "2026-07-06"),
            ("2026-07-07", "2026-07-09"),
        ]
        later = _spans_at(schedule, instance, datetime(2026, 7, 10, 10, tzinfo=UTC))
        assert later == [("2026-07-01", "2026-07-07"), ("2026-07-08", "2026-07-10")]

        # Skip July 2 while July 1 is partial.
        assert run(defs, instance, ("2026-07-03", "2026-07-08")).success
        assert coverage(database(tmp_path)) == {
            NAME: datetime(2026, 7, 1, 10, tzinfo=UTC)
        }

        spans = _spans_at(schedule, instance, clock[0])
        assert spans == before_gap
        for span in spans:
            assert run(defs, instance, span).success

    # Coverage moves on once July 1 is read again in full.
    assert coverage(database(tmp_path)) == {NAME: datetime(2026, 7, 9, 10, tzinfo=UTC)}
