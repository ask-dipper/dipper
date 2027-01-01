"""Import the days Dagster recorded into the load record, or compare the two
(ADR 0124). Run it in a stack's ingestion container:

    python -m analytics_ingestion.defs.load_history import
    python -m analytics_ingestion.defs.load_history compare

``import`` copies every day and snapshot read that Dagster holds, those read
in part too, then compares. Nothing loads before one finishes, and then loads
go by the load record, so it asks for ``--again`` to run once more: only after
an older release has run on the stack. ``compare`` changes no record. Both print each difference, by table and
day, and exit with 1 while there is any. A load that finishes meanwhile can
show as one; running the import again settles it.
"""

import argparse
import os
import sys
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import cast
from zoneinfo import ZoneInfo

import dagster as dg
from analytics_client_config import ClientConfig, load, raw_target_name

from analytics_ingestion.defs.retention import options_for
from analytics_ingestion.kit import load_record, windowed
from analytics_ingestion.kit.history_trim import applied_floor
from analytics_ingestion.kit.load_record import (
    DayRead,
    LoadRecord,
    RawTable,
    SnapshotRead,
    TableRecord,
    day_read,
)
from analytics_ingestion.kit.raw_assets import raw_table, table_path
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.registry import default_registry

# Events fetched at once; SQLite binds at most 999 values in one query.
PAGE = 500
# A load records a day and then reports it to Dagster, moments apart.
LOOKS = 3
SECONDS_BETWEEN_LOOKS = 2.0

type Bounds = tuple[datetime, datetime]


@dataclass(frozen=True)
class Difference:
    """One day, or the snapshot read, on which the two records differ."""

    table: RawTable
    day: date | None
    dagster: str
    recorded: str

    def __str__(self) -> str:
        what = "snapshot" if self.day is None else self.day.isoformat()
        return (
            f"{self.table} {what}: Dagster has {self.dagster}, "
            f"the load record has {self.recorded}"
        )


def _facts(found: dg.AssetMaterialization | None) -> dict[str, object]:
    if found is None:
        return {}
    return {name: value.value for name, value in found.metadata.items()}


@dataclass(frozen=True)
class DagsterHistory:
    """What Dagster's materializations say of each raw table."""

    instance: dg.DagsterInstance
    zone: ZoneInfo
    # The first day a source keeps, when its history was trimmed.
    kept_from: Callable[[str], date | None]

    def tables(self) -> set[RawTable]:
        keys = self.instance.get_asset_keys(prefix=["raw"])
        return {table for key in keys if (table := raw_table(key.path)) is not None}

    def read(self, table: RawTable) -> TableRecord:
        """``table``'s days and snapshot read, without the days that a trim
        deleted: Dagster can't forget single days."""
        key = dg.AssetKey(table_path(table.source, table.table))
        floor = self.kept_from(table.source)
        days = sorted(
            day
            for day in self.instance.get_materialized_partitions(key)
            if floor is None or date.fromisoformat(day) >= floor
        )
        reads = {read.day: read for read in self._days(key, days)}
        return TableRecord(reads, self._snapshot(key))

    def _snapshot(self, key: dg.AssetKey) -> SnapshotRead | None:
        event = self.instance.get_latest_materialization_event(key)
        found = None if event is None else event.asset_materialization
        if event is None or found is None or found.partition is not None:
            return None
        ended = _facts(found).get("window_end")
        if ended is None:
            return None
        return SnapshotRead(datetime.fromisoformat(str(ended)), event.run_id)

    def _days(self, key: dg.AssetKey, days: Sequence[str]) -> Iterator[DayRead]:
        if not days:
            return
        daily = dg.DailyPartitionsDefinition(
            start_date=days[0], timezone=self.zone.key, end_offset=1
        )
        latest = self.instance.get_latest_storage_id_by_partition(
            key, dg.DagsterEventType.ASSET_MATERIALIZATION, partitions=set(days)
        )
        for at in range(0, len(days), PAGE):
            ids = [latest[day] for day in days[at : at + PAGE]]
            scope = dg.AssetRecordsFilter(asset_key=key, storage_ids=ids)
            page = self.instance.fetch_materializations(scope, limit=len(ids))
            for record in page.records:
                day = record.partition_key
                if day is None:
                    continue
                window = daily.time_window_for_partition_key(day)
                bounds = (window.start, window.end)
                read = day_read(
                    bounds, _facts(record.asset_materialization), record.run_id
                )
                if read.covers_through is None or read.covers_through < window.end:
                    read = self._best(key, day, bounds)
                yield read

    def _best(self, key: dg.AssetKey, day: str, bounds: Bounds) -> DayRead:
        """The read that says most about ``day``. The last one can say less,
        when it started before another and finished after it."""
        scope = dg.AssetRecordsFilter(asset_key=key, asset_partitions=[day])
        best = day_read(bounds, {}, "")
        cursor: str | None = None
        while True:
            page = self.instance.fetch_materializations(
                scope, limit=PAGE, cursor=cursor, ascending=True
            )
            for record in page.records:
                read = day_read(
                    bounds, _facts(record.asset_materialization), record.run_id
                )
                if read.beats(best):
                    best = read
            if not page.has_more:
                return best
            cursor = page.cursor


def trimmed(env: Mapping[str, str], config: ClientConfig, source: str) -> date | None:
    """The first day ``source`` keeps: what client.yaml says while it is on,
    else what the warehouse says a trim applied before it was turned off."""
    declaration = default_registry().declarations.get(source.partition(".")[0])
    if declaration is None or declaration.history_trim is None:
        return None
    options = options_for(config, source)
    if options is not None:
        return options.retain_from
    if target(env, raw_target_name(source)).existing() is None:
        return None
    return applied_floor(windowed.pipeline(source, env), source)


def dagster_history(
    instance: dg.DagsterInstance, env: Mapping[str, str]
) -> DagsterHistory:
    config = load(env)
    zone = ZoneInfo(config.reporting_time_zone)
    floors: dict[str, date | None] = {}

    def kept_from(source: str) -> date | None:
        if source not in floors:
            floors[source] = trimmed(env, config, source)
        return floors[source]

    return DagsterHistory(instance, zone, kept_from)


def _told(read: DayRead | None) -> str:
    if read is None:
        return "no load"
    covers = read.covers_through
    claim = "nothing" if covers is None else covers.isoformat()
    return f"a read through {read.read_through.isoformat()} that covers {claim}"


def table_differences(
    table: RawTable, dagster: TableRecord, recorded: TableRecord
) -> list[Difference]:
    found: list[Difference] = []
    for day in sorted(dagster.days.keys() | recorded.days.keys()):
        then, now = dagster.days.get(day), recorded.days.get(day)
        if _told(then) != _told(now):
            found.append(Difference(table, day, _told(then), _told(now)))
    old, new = (
        "no load" if read is None else f"a read through {read.read_through.isoformat()}"
        for read in (dagster.snapshot, recorded.snapshot)
    )
    if old != new:
        found.append(Difference(table, None, old, new))
    return found


def compare(history: DagsterHistory, record: LoadRecord) -> list[Difference]:
    """Every difference, by table and day. A table that differs is looked at
    again, since a load may be between its two records."""
    found: list[Difference] = []
    tables = history.tables() | record.tables()
    for table in sorted(tables, key=str):
        differing: list[Difference] = []
        for look in range(LOOKS):
            if look:
                time.sleep(SECONDS_BETWEEN_LOOKS)
            dagster = history.read(table)
            differing = table_differences(table, dagster, record.read(table))
            if not differing:
                break
        found += differing
    return found


def import_history(history: DagsterHistory, record: LoadRecord) -> list[Difference]:
    """Copy what Dagster holds; what still differs. The import counts as
    finished only when nothing does."""
    for table in sorted(history.tables() | record.tables(), key=str):

        def read(table: RawTable = table) -> TableRecord:
            return history.read(table)

        record.import_table(table, read)
    found = compare(history, record)
    if not found:
        record.finish_import()
    return found


def main(arguments: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    _ = parser.add_argument("command", choices=["import", "compare"])
    _ = parser.add_argument(
        "--again", action="store_true", help="import although one has finished"
    )
    asked = cast(dict[str, object], vars(parser.parse_args(arguments)))
    command = asked["command"]
    record = load_record.open_record(os.environ)
    if command == "import" and record.imported_at() and not asked["again"]:
        sys.stderr.write(
            "The history is already imported, and loads now go by the load "
            "record. Import again, with --again, only after an older release "
            "has run on this stack.\n"
        )
        return 2
    with dg.DagsterInstance.get() as instance:
        history = dagster_history(instance, os.environ)
        work = import_history if command == "import" else compare
        found = work(history, record)
    for difference in found:
        sys.stdout.write(f"{difference}\n")
    tables = record.tables()
    sys.stdout.write(f"{len(tables)} tables recorded, {len(found)} differences\n")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
