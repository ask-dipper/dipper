"""How far a read of days lets a source claim it is complete (``kit.partitioned``,
Evidence), for any caller that records its own loads."""

from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import datetime

import dagster as dg

from analytics_ingestion.kit import incremental, windowed
from analytics_ingestion.kit.load_record import LoadRecord
from analytics_ingestion.kit.plan import Days, gap_free


@dataclass(frozen=True)
class DaysRead:
    """One finished read of windowed tables: its first and last day, the tables
    it wrote, what the load reported and where the read stopped."""

    span: tuple[str, str]
    tables: Collection[str]
    metadata: windowed.Metadata
    end: datetime


def claim_through(
    days: Days, snapshots: Iterable[dg.AssetKey], record: LoadRecord, read: DaysRead
) -> datetime | None:
    """The instant every table is complete through, or None while a gap, in
    time or in tables, remains. Ask before recording ``read``'s own days."""
    loading = {
        key: name in read.tables
        for name, key in days.windowed.items()
        if key not in days.weekly
    }
    at = incremental.held_back_snapshots(
        record, snapshots, windowed.coverage_end(read.metadata, read.end)
    )
    claim = incremental.held_back_windowed(record, loading, read.span[1], at)
    if claim is None or not gap_free(record, days.daily, read.span, loading):
        return None
    return claim
