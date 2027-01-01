"""Where an incremental refresh reads on from (``kit.partitioned``).

A partition's first read starts at the beginning of that day. Every later one
reads the windowed tables from ``OVERLAP`` before the earliest end of that
day's last read, named in the ``READ_FROM`` run tag. Daily snapshots run on the
companion daily audit schedule (ADR 0077).
"""

from collections.abc import Iterable, Mapping
from datetime import UTC, datetime, timedelta

import dagster as dg
from dagster._core.storage.tags import (
    BACKFILL_ID_TAG,
    PARENT_RUN_ID_TAG,
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

from analytics_ingestion.kit.load_record import DayRead, LoadRecord, TableRecord
from analytics_ingestion.kit.raw_assets import raw_table

# How far before the last read's end an incremental refresh reads again, for
# changes the source indexed late.
OVERLAP = timedelta(minutes=5)


def live_refresh(tags: Mapping[str, str]) -> bool:
    """Exclude repair, backfill and manual runs, including re-executions
    that inherited a scheduled run's tags."""
    return (
        tags.get(SCHEDULE_NAME_TAG, "").endswith("_refresh_schedule")
        and bool(tags.get(SCHEDULED_EXECUTION_TIME_TAG))
        and BACKFILL_ID_TAG not in tags
        and PARENT_RUN_ID_TAG not in tags
        and not tags.get(RUN_KEY_TAG, "").endswith(":repair")
    )


def retry_from(window: tuple[datetime, datetime], first: datetime) -> datetime | None:
    """Optional covering range for a refused live read. The consumer sets
    both limits: never before history starts, never more than 24 hours."""
    start, end = window
    hour = timedelta(hours=1)
    earlier = start - hour if end - start <= hour else end - timedelta(days=1)
    allowed = max(earlier, first.astimezone(UTC))
    return allowed if allowed < start else None


type Reads = Mapping[str, DayRead]


def _recorded(record: LoadRecord, key: dg.AssetKey) -> TableRecord:
    table = raw_table(key.path)
    if table is None:
        raise ValueError(f"{key.to_user_string()} is not a raw table")
    return record.read(table)


def day_reads(record: LoadRecord, key: dg.AssetKey) -> Reads:
    """The recorded read of each of ``key``'s days, by partition key."""
    return {day.isoformat(): read for day, read in _recorded(record, key).days.items()}


def read_on_from(
    record: LoadRecord,
    windowed: Iterable[dg.AssetKey],
    day: tuple[str, datetime],
) -> datetime | None:
    """Where an incremental refresh reads ``day`` (its partition key and
    start) from: ``OVERLAP`` before the earliest end of each ``windowed``
    table's read of it, or None when any table has no read of it."""
    today, began = day
    ends: list[datetime] = []
    for key in windowed:
        found = day_reads(record, key).get(today)
        if found is None:
            return None
        ends.append(found.read_through)
    if not ends:
        return None
    return max(began, min(ends) - OVERLAP)


def complete_days(
    daily: dg.DailyPartitionsDefinition, reads: Reads, days: Iterable[str]
) -> set[str]:
    """The subset of ``days`` whose read reached that day's partition end."""
    return {
        day
        for day in days
        if (read := reads.get(day)) is not None
        and read.read_through
        >= daily.time_window_for_partition_key(day).end.astimezone(UTC)
    }


def held_back_snapshots(
    record: LoadRecord,
    snapshots: Iterable[dg.AssetKey],
    claim: datetime | None,
) -> datetime | None:
    """``claim``, no later than the start of each snapshot table's last read;
    None while one has never been read."""
    if claim is None:
        return None
    for key in snapshots:
        found = _recorded(record, key).snapshot
        if found is None:
            return None
        claim = min(claim, found.read_through)
    return claim


def held_back_windowed(
    record: LoadRecord,
    loading: Mapping[dg.AssetKey, bool],
    day: str,
    claim: datetime | None,
) -> datetime | None:
    """Cap ``claim`` at what every unselected windowed table's read of ``day``
    covers."""
    if claim is None:
        return None
    for key, loads in loading.items():
        if loads:
            continue
        read = day_reads(record, key).get(day)
        if read is None or read.covers_through is None:
            return None
        claim = min(claim, read.covers_through)
    return claim
