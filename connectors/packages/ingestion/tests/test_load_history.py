"""Loads write the load record beside Dagster's materializations, and the
import and the comparison hold the two together (ADR 0124)."""

import os
from collections.abc import Iterator
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import pytest

from analytics_ingestion.defs import load_history
from analytics_ingestion.defs.load_history import (
    DagsterHistory,
    compare,
    import_history,
    main,
)
from analytics_ingestion.kit import load_record, partitioned
from analytics_ingestion.kit.incremental import complete_days
from analytics_ingestion.kit.load_record import LoadRecord, RawTable
from tests.client_files import client
from tests.duckdb_reads import raw_rows
from tests.source_environment import write_settings
from tests.test_partitioned import (
    EVENTS,
    NAME,
    SNAPSHOT,
    TABLES,
    Recorder,
    database,
    definitions,
    run,
)

ZONE = ZoneInfo("America/New_York")
EVENT_DAYS = RawTable(NAME, "events")


def no_floor(_: str) -> date | None:
    return None


@pytest.fixture(autouse=True)
def one_look(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(load_history, "LOOKS", 1)


@pytest.fixture
def record() -> LoadRecord:
    return load_record.open_record({})


@pytest.fixture
def instance(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[dg.DagsterInstance]:
    for name, value in write_settings(tmp_path).items():
        monkeypatch.setenv(name, value)
    with dg.instance_for_test() as opened:
        yield opened


def history(instance: dg.DagsterInstance, zone: ZoneInfo = ZONE) -> DagsterHistory:
    return DagsterHistory(instance, zone, no_floor)


def loaded_days(record: LoadRecord, table: RawTable = EVENT_DAYS) -> list[str]:
    return sorted(day.isoformat() for day in record.read(table).days)


def test_a_load_records_every_table_it_wrote(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    record: LoadRecord,
) -> None:
    defs = definitions(monkeypatch, tmp_path, Recorder((*TABLES, SNAPSHOT)))
    done = run(defs, instance, ("2026-07-01", "2026-07-03"))

    found = record.read(EVENT_DAYS).days
    assert loaded_days(record) == ["2026-07-01", "2026-07-02", "2026-07-03"]
    for day, read in found.items():
        ends = datetime.combine(day + timedelta(days=1), time(), ZONE)
        assert read.read_through == read.covers_through == ends.astimezone(UTC)
        assert read.run_id == done.run_id
    assert record.read(RawTable(NAME, "lists")).snapshot is not None
    assert compare(history(instance), record) == []


def test_today_is_recorded_only_as_far_as_it_was_read(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    record: LoadRecord,
) -> None:
    today = datetime.now(ZONE).date()
    _ = run(
        definitions(monkeypatch, tmp_path, Recorder()),
        instance,
        (today.isoformat(), today.isoformat()),
    )

    assert record.read(EVENT_DAYS).days[today].read_through <= datetime.now(UTC)
    assert compare(history(instance), record) == []


def test_a_load_stopped_before_it_records_is_read_again_without_duplicates(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    record: LoadRecord,
) -> None:
    defs = definitions(monkeypatch, tmp_path, Recorder())
    day = ("2026-07-01", "2026-07-01")

    def stopped(*_: object) -> None:
        raise dg.Failure("stopped", allow_retries=False)

    with monkeypatch.context() as patch:
        patch.setattr(partitioned, "record_days", stopped)
        with pytest.raises(dg.Failure, match="stopped"):
            _ = run(defs, instance, day)
    # The rows are there, and neither record says so.
    count = "select count(*) from raw_roster.events"
    assert raw_rows(database(tmp_path), count) == [(1,)]
    assert loaded_days(record) == []
    assert not instance.get_materialized_partitions(EVENTS)

    assert run(defs, instance, day).success
    assert raw_rows(database(tmp_path), count) == [(1,)]
    assert loaded_days(record) == ["2026-07-01"]


def test_an_import_takes_over_whole_partial_and_snapshot_reads(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    record: LoadRecord,
) -> None:
    """As on a stack whose earlier release wrote only to Dagster."""
    defs = definitions(monkeypatch, tmp_path, Recorder((*TABLES, SNAPSHOT)))
    today = datetime.now(ZONE).date().isoformat()
    for span in (("2026-07-01", "2026-07-03"), (today, today)):
        assert run(defs, instance, span).success
    tables = [EVENT_DAYS, RawTable(NAME, "others"), RawTable(NAME, "lists")]
    written = [record.read(table) for table in tables]
    record.clear(NAME)
    assert len(compare(history(instance), record)) == 9

    for _ in range(2):
        assert import_history(history(instance), record) == []
        assert [record.read(table) for table in tables] == written
    assert record.imported_at() is not None


def test_an_import_forgets_a_day_that_dagster_lacks(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    record: LoadRecord,
) -> None:
    """A person can wipe an asset in Dagster's UI so that it loads again."""
    defs = definitions(monkeypatch, tmp_path, Recorder())
    assert run(defs, instance, ("2026-07-01", "2026-07-02")).success
    instance.wipe_assets([EVENTS])

    assert import_history(history(instance), record) == []
    assert loaded_days(record) == []
    assert record.tables() == {RawTable(NAME, "others")}


def test_neither_command_counts_a_day_that_a_trim_deleted(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    record: LoadRecord,
) -> None:
    defs = definitions(monkeypatch, tmp_path, Recorder())
    assert run(defs, instance, ("2026-07-01", "2026-07-03")).success
    record.clear(NAME)

    def floor(_: str) -> date | None:
        return date(2026, 7, 2)

    kept = DagsterHistory(instance, ZONE, floor)
    assert import_history(kept, record) == []
    assert loaded_days(record) == ["2026-07-02", "2026-07-03"]


def materialize(instance: dg.DagsterInstance, day: str, ends: datetime) -> None:
    metadata = {"window_end": ends.isoformat()}
    instance.report_runless_asset_event(
        dg.AssetMaterialization(EVENTS, partition=day, metadata=metadata)
    )


def test_the_longest_read_counts_when_a_shorter_one_was_reported_last(
    instance: dg.DagsterInstance, record: LoadRecord
) -> None:
    noon = datetime(2026, 7, 1, 16, tzinfo=UTC)
    materialize(instance, "2026-07-01", noon)
    materialize(instance, "2026-07-01", noon - timedelta(hours=3))

    assert import_history(history(instance), record) == []
    assert record.read(EVENT_DAYS).days[date(2026, 7, 1)].read_through == noon


@pytest.mark.parametrize(
    ("zone", "day"),
    [
        ("America/New_York", "2026-03-08"),  # 23 hours.
        ("America/New_York", "2026-11-01"),  # 25 hours.
        ("Australia/Lord_Howe", "2026-04-05"),  # Half an hour.
        ("America/Havana", "2026-03-08"),  # Midnight doesn't exist.
        ("America/Havana", "2026-11-01"),  # Midnight comes twice.
        ("Asia/Kathmandu", "2026-07-01"),  # 45 minutes off the hour.
        ("UTC", "2026-07-01"),
    ],
)
@pytest.mark.parametrize("short", [timedelta(), timedelta(minutes=1)])
def test_a_day_is_complete_where_dagster_says_it_is(
    instance: dg.DagsterInstance, zone: str, day: str, short: timedelta
) -> None:
    record = load_record.open_record({})
    daily = dg.DailyPartitionsDefinition(start_date=day, timezone=zone, end_offset=1)
    ends = daily.time_window_for_partition_key(day).end.astimezone(UTC)
    materialize(instance, day, ends - short)

    assert import_history(history(instance, ZoneInfo(zone)), record) == []

    [(recorded, read)] = record.read(EVENT_DAYS).days.items()
    assert recorded.isoformat() == day
    whole = complete_days(instance, daily, EVENTS, [day]) == {day}
    assert (read.read_through >= ends) == whole == (not short)


def test_the_commands_report_each_difference_and_fail(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    instance: dg.DagsterInstance,
    capsys: pytest.CaptureFixture[str],
) -> None:
    record = load_record.open_record({})
    defs = definitions(monkeypatch, tmp_path, Recorder())
    assert run(defs, instance, ("2026-07-01", "2026-07-03")).success
    assert client(monkeypatch, tmp_path, zone=ZONE.key)
    assert os.environ["DAGSTER_HOME"]
    assert main(["compare"]) == 0
    record.clear(NAME, tables=["events"], before=date(2026, 7, 2))
    _ = capsys.readouterr()

    assert main(["compare"]) == 1
    said = capsys.readouterr().out.splitlines()
    assert said[0].startswith("roster.events 2026-07-01: Dagster has a read through")
    assert said[0].endswith("the load record has no load")
    assert said[1:] == ["2 tables recorded, 1 differences"]
    assert loaded_days(record) == ["2026-07-02", "2026-07-03"]

    assert main(["import"]) == 0
    assert main(["compare"]) == 0
