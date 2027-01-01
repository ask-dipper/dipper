"""Record what a load of the reference Dagster consumer read, in our own record
(``kit.load_record``, ADR 0124), beside its Dagster materializations.

Call these once the rows are in the warehouse and before reporting the
materializations. A crash in between leaves the day recorded here and not in
Dagster, whose rows are loaded all the same."""

import logging
import os
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

import dagster as dg

from analytics_ingestion.kit import load_record, windowed
from analytics_ingestion.kit.load_record import RawTable, SnapshotRead, day_read
from analytics_ingestion.kit.windowed import Metadata

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Loaded:
    """Tables of a source that one run has written, and what the load reported."""

    source: str
    tables: Iterable[str]
    metadata: Metadata
    run_id: str


def record_days(
    loaded: Loaded, daily: dg.DailyPartitionsDefinition, span: tuple[str, str]
) -> None:
    """Record each day of ``span`` for each of the windowed tables."""
    days = daily.get_partition_keys_in_range(dg.PartitionKeyRange(*span))
    windows = [daily.time_window_for_partition_key(day) for day in days]
    began = datetime.fromisoformat(str(loaded.metadata["window_start"]))
    resumed = began if began > windows[0].start else None
    record = load_record.open_record(os.environ)
    for table in loaded.tables:
        facts = windowed.read_facts(loaded.metadata, table)
        reads = [day_read((w.start, w.end), facts, loaded.run_id) for w in windows]
        if not record.save_days(RawTable(loaded.source, table), reads, resumed):
            log.warning(
                "%s.%s: read %s from %s on, but nothing records the hours before, "
                "so the load record leaves that day as it was",
                loaded.source,
                table,
                days[0],
                began.isoformat(),
            )


def record_snapshots(loaded: Loaded) -> None:
    """Record one full read of each of the snapshot tables."""
    record = load_record.open_record(os.environ)
    for table in loaded.tables:
        facts = windowed.read_facts(loaded.metadata, table)
        through = datetime.fromisoformat(str(facts["window_end"]))
        record.save_snapshot(
            RawTable(loaded.source, table), SnapshotRead(through, loaded.run_id)
        )
