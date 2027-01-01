"""Our own record of loaded days (ADR 0124): what it keeps, and what it refuses."""

from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta

import pytest

from analytics_ingestion.kit import load_record
from analytics_ingestion.kit.load_record import (
    DayRead,
    LoadRecord,
    RawTable,
    SnapshotRead,
    TableRecord,
    day_read,
)

ORDERS = RawTable("bigquery.shop", "orders")
DAY = date(2026, 7, 1)
BEGINS = datetime(2026, 7, 1, tzinfo=UTC)
NOON = BEGINS + timedelta(hours=12)
ENDS = BEGINS + timedelta(days=1)


@pytest.fixture
def record() -> LoadRecord:
    return load_record.open_record({})


def read(through: datetime, covers: datetime | None, run: str = "run") -> DayRead:
    return DayRead(DAY, through, covers, run)


def kept(record: LoadRecord, table: RawTable = ORDERS) -> DayRead:
    return record.read(table).days[DAY]


def test_a_day_read_until_noon_is_finished_later(record: LoadRecord) -> None:
    assert record.save_days(ORDERS, [read(NOON, NOON)])
    assert kept(record).read_through == NOON

    assert record.save_days(ORDERS, [read(ENDS, ENDS)], resumed_at=NOON)

    assert kept(record) == read(ENDS, ENDS)


def test_a_repeat_or_a_shorter_read_changes_nothing(record: LoadRecord) -> None:
    whole = read(ENDS, ENDS, "first")
    for each in (whole, read(ENDS, ENDS, "again"), read(NOON, NOON, "short")):
        assert record.save_days(ORDERS, [each])

    assert kept(record) == whole


@pytest.mark.parametrize(
    ("reads", "best"),
    [
        ([read(NOON, None), read(NOON, BEGINS)], read(NOON, BEGINS)),
        ([read(NOON, BEGINS), read(NOON, NOON)], read(NOON, NOON)),
        ([read(NOON, NOON), read(NOON, None)], read(NOON, NOON)),
        # How far the read got decides first.
        ([read(NOON, NOON), read(ENDS, None)], read(ENDS, None)),
    ],
)
def test_the_read_that_says_most_stays(
    record: LoadRecord, reads: Sequence[DayRead], best: DayRead
) -> None:
    for each in reads:
        _ = record.save_days(ORDERS, [each])

    assert kept(record) == best
    first, second = reads
    assert (second if second.beats(first) else first) == best


@pytest.mark.parametrize("before", [None, NOON - timedelta(hours=1)])
def test_a_read_that_started_past_the_record_leaves_its_first_day(
    record: LoadRecord, before: datetime | None
) -> None:
    """Such as one planned before a drop forgot the morning."""
    if before is not None:
        _ = record.save_days(ORDERS, [read(before, before)])
    tomorrow = DayRead(DAY + timedelta(days=1), ENDS, ENDS, "run")

    assert not record.save_days(ORDERS, [read(ENDS, ENDS), tomorrow], resumed_at=NOON)

    days = record.read(ORDERS).days
    assert days.get(DAY) == (None if before is None else read(before, before))
    assert days[tomorrow.day] == tomorrow


def test_a_history_load_of_many_days_is_kept_whole(record: LoadRecord) -> None:
    days = [
        DayRead(DAY + timedelta(days=n), ENDS, ENDS, "history") for n in range(1000)
    ]
    assert record.save_days(ORDERS, days)

    assert list(record.read(ORDERS).days.values()) == days


def test_a_snapshot_keeps_its_latest_read(record: LoadRecord) -> None:
    for through in (NOON, ENDS, BEGINS):
        record.save_snapshot(ORDERS, SnapshotRead(through, "run"))

    assert record.read(ORDERS) == TableRecord({}, SnapshotRead(ENDS, "run"))


def test_clearing_forgets_only_what_it_names(record: LoadRecord) -> None:
    lines = RawTable("bigquery.shop", "lines")
    others = (RawTable("bigquery", "orders"), RawTable("bigquery.shop_eu", "orders"))
    later = DayRead(DAY + timedelta(days=1), ENDS, ENDS, "run")
    for table in (ORDERS, lines, *others):
        _ = record.save_days(table, [read(ENDS, ENDS), later])
        record.save_snapshot(table, SnapshotRead(ENDS, "run"))

    record.clear("bigquery.shop", tables=["orders"], before=later.day)
    assert list(record.read(ORDERS).days) == [later.day]
    assert record.read(ORDERS).snapshot is not None

    record.clear("bigquery.shop", tables=["orders"])
    assert record.tables() == {lines, *others}

    record.clear("bigquery.shop")
    assert record.tables() == set(others)


def test_a_clearing_that_fails_forgets_nothing(record: LoadRecord) -> None:
    """Nothing is deleted from the warehouse until the days are gone."""
    _ = record.save_days(ORDERS, [read(ENDS, ENDS)])

    with pytest.raises(OSError, match="stopped"), record.clearing(ORDERS.source):
        raise OSError("stopped")

    assert kept(record) == read(ENDS, ENDS)


def test_what_was_taken_goes_back(record: LoadRecord) -> None:
    _ = record.save_days(ORDERS, [read(ENDS, ENDS)])
    record.save_snapshot(ORDERS, SnapshotRead(NOON, "run"))
    whole = record.read(ORDERS)

    held = record.take(ORDERS)
    assert record.read(ORDERS) == TableRecord({}, None)

    record.put_back(ORDERS, held)
    assert record.read(ORDERS) == whole


@pytest.mark.parametrize(
    ("facts", "through", "covers"),
    [
        ({"window_end": ENDS + timedelta(days=5)}, ENDS, ENDS),
        ({"window_end": NOON}, NOON, NOON),
        ({"window_end": ENDS, "coverage_end": NOON}, ENDS, NOON),
        ({"window_end": ENDS, "coverage_end": ""}, ENDS, None),
        # A read that says nothing of itself has loaded no hour for sure.
        ({}, BEGINS, None),
    ],
)
def test_a_read_counts_no_further_than_its_day(
    facts: dict[str, object], through: datetime, covers: datetime | None
) -> None:
    found = day_read((BEGINS, ENDS), facts, "run")
    assert found == DayRead(DAY, through, covers, "run")


def test_an_import_finishes_only_when_told(record: LoadRecord) -> None:
    assert record.imported_at() is None
    record.finish_import()
    assert record.imported_at() is not None
