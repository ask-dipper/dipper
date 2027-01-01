"""How the reference Dagster consumer uses our own record of what has loaded
(``kit.load_record``, ADR 0124): ``ready_record`` opens it for planning, and the
others record what a load read, beside its Dagster materializations.

Record a load once the rows are in the warehouse and before reporting the
materializations. A crash in between leaves the day recorded here and not in
Dagster, whose rows are loaded all the same."""

import logging
import os
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

import dagster as dg

from analytics_ingestion.kit import load_record, windowed
from analytics_ingestion.kit.load_record import (
    LoadRecord,
    RawTable,
    SnapshotRead,
    day_read,
)
from analytics_ingestion.kit.raw_assets import raw_table
from analytics_ingestion.kit.windowed import Metadata

log = logging.getLogger(__name__)

IMPORT = "python -m analytics_ingestion.defs.load_history import"


def ready_record(instance: dg.DagsterInstance) -> LoadRecord:
    """The record, once it holds everything that has loaded. A record without
    its history would look as if nothing had loaded, so this refuses until an
    import has finished with no difference. A stack where nothing has loaded
    yet has nothing to import."""
    record = load_record.open_record(os.environ)
    if record.imported_at() is None:
        if record.tables() or _has_loaded(instance):
            raise dg.Failure(
                "The record of loaded days lacks this stack's history, so nothing "
                f"loads yet. In the ingestion container, run: {IMPORT}",
                allow_retries=False,
            )
        record.finish_import()
    return record


def _has_loaded(instance: dg.DagsterInstance) -> bool:
    """Whether Dagster holds a load that an import would copy."""
    for key in instance.get_asset_keys(prefix=["raw"]):
        if raw_table(key.path) is None:
            continue
        if instance.get_materialized_partitions(key):
            return True
        event = instance.get_latest_materialization_event(key)
        found = None if event is None else event.asset_materialization
        if found is not None and "window_end" in found.metadata:
            return True
    return False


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
