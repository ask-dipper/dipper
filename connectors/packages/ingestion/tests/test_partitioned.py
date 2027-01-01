"""The reference Dagster consumer of a windowed source: one asset per table,
partitions, runs, schedule and coverage, proven with a source that records
the windows it is asked for."""

from __future__ import annotations

import os
from collections.abc import Iterator, Mapping
from datetime import UTC, date, datetime
from pathlib import Path

import dagster as dg
import dlt
import pytest
from analytics_client_config import Refresh
from dlt.extract.source import DltSource

from analytics_ingestion.kit.partitioned import Plan, partitioned_capture
from analytics_ingestion.kit.partitioned_schedules import RANGE_END, RANGE_START
from analytics_ingestion.kit.plan import DAYS_PER_RUN
from analytics_ingestion.kit.reads import Slots
from analytics_ingestion.kit.windowed import Table, WindowedSource, WindowRead
from tests.client_files import client
from tests.dagster_runs import turn_on_refresh
from tests.duckdb_reads import coverage
from tests.source_environment import write_settings

FIRST = date(2026, 7, 1)
NAME = "roster"  # Any listed source with a settings file will do.
JOB = "fake_load"
EVENTS = dg.AssetKey(["raw", NAME, "events"])
OTHERS = dg.AssetKey(["raw", NAME, "others"])
LISTS = dg.AssetKey(["raw", NAME, "lists"])
TABLES = tuple(
    Table(name, ("day",), "day", f"Fake {name}.") for name in ("events", "others")
)
SNAPSHOT = Table("lists", ("id",), None, "A fake snapshot.")


class Recorder:
    def __init__(
        self,
        tables: tuple[Table, ...] = TABLES,
        first: date | None = FIRST,
        *,
        weekly: frozenset[str] = frozenset(),
        incremental: bool = False,
    ) -> None:
        self.tables = tables
        self.first = first
        self.weekly = weekly
        # Plan.weekly_rereads, set on the recorder for the tests of it.
        self.weekly_rereads: Mapping[str, int] = {}
        # Plan.days_per_run and Plan.api_budget for tests that override them.
        self.days_per_run: int = DAYS_PER_RUN
        self.api_budget: str | None = None
        # Plan.incremental for the definitions built on this source.
        self.incremental = incremental
        self.unread: dict[str, int] = {}
        self.windows: list[tuple[datetime, datetime]] = []

    def read(
        self, _env: Mapping[str, str], start: datetime, end: datetime
    ) -> DltSource | WindowRead:
        self.windows.append((start, end))
        day = {"day": start.date().isoformat()}

        tables = self.tables

        @dlt.source(name="fake")
        def fake() -> Iterator[object]:
            for table in tables:
                if table.windowed:
                    # A table filtered on an instant has one, as kit.prune needs.
                    at = {"at": start} if table.window_field == "at" else {}
                    yield dlt.resource(
                        [{**day, **at}],
                        name=table.name,
                        primary_key="day",
                        write_disposition="merge",
                    )
                else:
                    # A pruning snapshot lists the key of what it prunes.
                    row = {"id": 1, **(day if table.prunes else {})}
                    yield dlt.resource(
                        [row], name=table.name, write_disposition="replace"
                    )

        return WindowRead(fake(), end, self.unread) if self.unread else fake()


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, str]:
    found = write_settings(tmp_path)
    for name, value in found.items():
        monkeypatch.setenv(name, value)
    return found


def definitions(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    recorder: Recorder,
    schedule: Refresh | None = None,
) -> dg.Definitions:
    config = client(
        monkeypatch,
        tmp_path,
        "sources:\n  roster: {history_start: 2026-07-01}\n",
        zone="America/New_York",
    )
    source = WindowedSource(NAME, recorder.tables, recorder.read)
    plan = Plan(
        recorder.first,
        JOB,
        schedule,
        days_per_run=recorder.days_per_run,
        incremental=recorder.incremental,
        slots=Slots(weekly=recorder.weekly, weekly_days=recorder.weekly_rereads),
        api_budget=recorder.api_budget,
    )
    return partitioned_capture(config, dict(os.environ), source, plan)


def run(
    defs: dg.Definitions,
    instance: dg.DagsterInstance,
    days: tuple[str, str] | None,
    tables: list[dg.AssetKey] | None = None,
) -> dg.ExecuteInProcessResult:
    tags: dict[str, str] = {}
    if days is not None:
        tags = {RANGE_START: days[0], RANGE_END: days[1]}
    return defs.resolve_job_def(JOB).execute_in_process(
        instance=instance, tags=tags, asset_selection=tables
    )


def materialized(
    result: dg.ExecuteInProcessResult,
) -> dict[dg.AssetKey | None, object]:
    """Each table's rows, by asset."""
    return {
        event.asset_key: event.materialization.metadata["dagster/row_count"].value
        for event in result.get_asset_materialization_events()
    }


def database(tmp_path: Path) -> Path:
    return tmp_path / "state" / NAME / "local" / f"{NAME}.duckdb"


def test_an_unlisted_source_registers_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, env: dict[str, str]
) -> None:
    config = client(monkeypatch, tmp_path)
    source = WindowedSource(NAME, TABLES, Recorder().read)
    plan = Plan(FIRST, JOB, None)
    assert list(partitioned_capture(config, env, source, plan).assets or []) == []


@pytest.mark.usefixtures("env")
def test_a_snapshot_source_runs_unpartitioned_and_claims_its_read(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    defs = definitions(monkeypatch, tmp_path, Recorder((SNAPSHOT,)), Refresh("daily"))
    with dg.instance_for_test() as instance:
        before = datetime.now(UTC).replace(microsecond=0)
        assert run(defs, instance, None).success

    [(source, claim)] = coverage(database(tmp_path)).items()
    assert source == NAME
    assert before <= claim <= datetime.now(UTC)
    assert defs.resolve_job_def(JOB).partitions_def is None

    [schedule] = list(defs.schedules or [])
    assert isinstance(schedule, dg.ScheduleDefinition)
    with (
        dg.instance_for_test() as instance,
        dg.build_schedule_context(
            instance=instance,
            scheduled_execution_time=datetime(2026, 7, 10, 15, tzinfo=UTC),
        ) as context,
    ):
        data = schedule.evaluate_tick(context)

    [request] = data.run_requests or []
    assert RANGE_START not in request.tags


@pytest.mark.usefixtures("env")
def test_a_snapshot_source_needs_no_first_day_and_reads_from_the_epoch(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    recorder = Recorder((SNAPSHOT,), first=None)
    defs = definitions(monkeypatch, tmp_path, recorder)
    with dg.instance_for_test() as instance:
        assert run(defs, instance, None).success

    [(start, _)] = recorder.windows
    assert start == datetime(1970, 1, 1, tzinfo=UTC)
    with pytest.raises(ValueError, match="no first day"):
        _ = definitions(monkeypatch, tmp_path, Recorder(first=None))


def ticked(schedule: dg.ScheduleDefinition, at: datetime) -> dg.RunRequest:
    """The one run ``schedule`` asks for at ``at``."""
    with (
        dg.instance_for_test() as instance,
        dg.build_schedule_context(
            instance=instance, scheduled_execution_time=at
        ) as context,
    ):
        turn_on_refresh(instance, schedule)
        data = schedule.evaluate_tick(context)
    [request] = data.run_requests or []
    return request


class Cancelled(Recorder):
    """A load whose run is cancelled, or stopped at its max runtime, mid-read."""

    def read(
        self, _env: Mapping[str, str], start: datetime, end: datetime
    ) -> DltSource:
        self.windows.append((start, end))
        raise dg.DagsterExecutionInterruptedError


@pytest.mark.usefixtures("env")
def test_a_cancelled_load_is_not_retried(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    recorder = Cancelled()
    defs = definitions(monkeypatch, tmp_path, recorder)
    with dg.instance_for_test() as instance:
        result = defs.resolve_job_def(JOB).execute_in_process(
            instance=instance,
            tags={RANGE_START: "2026-07-01", RANGE_END: "2026-07-01"},
            raise_on_error=False,
        )

    assert not result.success
    assert not [e for e in result.all_events if e.is_step_up_for_retry]
    assert len(recorder.windows) == 1
