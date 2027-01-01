"""How the reference Dagster consumer runs one source (``kit.partitioned``):
its ``Plan``, and the asset key of each of the source's tables."""

from bisect import bisect_right
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

import dagster as dg
from analytics_client_config import Refresh
from analytics_client_config.run_tags import READ_FROM

from analytics_ingestion.kit.dagster import DEFAULT_MAX_RUNTIME
from analytics_ingestion.kit.incremental import Reads, complete_days, day_reads
from analytics_ingestion.kit.load_record import LoadRecord
from analytics_ingestion.kit.raw_assets import table_path
from analytics_ingestion.kit.reads import WEEKLY_RERUN_DAYS, Slots
from analytics_ingestion.kit.windowed import Table, WindowedSource

# Default days a backfill or plain catch-up run reads as one window: fewer
# runs to start than one a day, few enough days to fit a load's max runtime.
DAYS_PER_RUN = 7


@dataclass(frozen=True)
class Plan:
    """How this client runs a source: its first day, its job and the
    client.yaml ``schedule``. A source of snapshot tables only has no first
    day; its reads start at the Unix epoch."""

    first_day: date | None
    job_name: str
    schedule: Refresh | None
    # Days before the current one that each scheduled run reads again.
    rerun_days: int = 1
    # Most days one backfill or plain catch-up run reads as one window.
    days_per_run: int = DAYS_PER_RUN
    max_runtime: timedelta = DEFAULT_MAX_RUNTIME
    # The connector that supplies the settings file, such as
    # ``shopify`` for every Shopify source.
    settings: str | None = None
    # Whether scheduled runs after a day's first read on from the last one.
    incremental: bool = False
    # Which scheduled run reads each table that the refresh does not, or
    # not only (``Reads``).
    slots: Slots = Slots()
    # Shared upstream API budget name (``analytics/api-budget``), when several
    # sources draw from one quota and should take turns in the run queue.
    api_budget: str | None = None
    # When set, one job and optional refresh schedule is built per table
    # instead of one combined job for the whole source (ADR 0081). Each
    # table's own schedule, or None where it takes ``schedule``.
    table_schedules: Mapping[str, Refresh | None] | None = None
    # Setting path for schedule discovery tags, when not ``sources.<source>``,
    # such as ``sources.<source>.tables.<table>`` on a per-table schedule.
    schedule_setting: str | None = None
    # What the windowed rows are, for schedule descriptions, such as
    # "Gorgias ticket updates".
    rows: str | None = None

    def __post_init__(self) -> None:
        if self.days_per_run < 1:
            raise ValueError("days_per_run must be at least 1")

    @property
    def refresh_rerun_days(self) -> int:
        """Days before the current one a scheduled refresh reads again: at
        least a week when it runs weekly, so consecutive ticks overlap."""
        if self.schedule is not None and self.schedule.refresh == "weekly":
            return max(self.rerun_days, WEEKLY_RERUN_DAYS)
        return self.rerun_days


def spec(
    table: Table, key: dg.AssetKey, daily: dg.DailyPartitionsDefinition | None = None
) -> dg.AssetSpec:
    return dg.AssetSpec(
        key,
        description=table.description,
        group_name=key.path[1],
        kinds={"dlt"},
        partitions_def=daily,
        skippable=True,
    )


def table_keys(
    source: WindowedSource, tables: Iterable[Table] | None = None
) -> dict[str, dg.AssetKey]:
    """Each table's asset key, for ``tables`` or all of the source's."""
    return {
        table.name: dg.AssetKey(table_path(source.name, table.name))
        for table in (source.tables if tables is None else tables)
    }


def snapshot_keys(
    source: WindowedSource, weekly: frozenset[str] | None = None
) -> dict[str, dg.AssetKey]:
    """The snapshot tables' keys: all of them, or those not ``weekly``."""
    return table_keys(
        source,
        (
            t
            for t in source.tables
            if not t.windowed and (weekly is None or t.name not in weekly)
        ),
    )


def windowed_keys(source: WindowedSource) -> dict[str, dg.AssetKey]:
    return table_keys(source, (t for t in source.tables if t.windowed))


type Loaded = Mapping[dg.AssetKey, Reads]


def loaded_days(record: LoadRecord, keys: Iterable[dg.AssetKey]) -> Loaded:
    """Read each table's recorded days once for this run or tick."""
    return {key: day_reads(record, key) for key in dict.fromkeys(keys)}


def _first_hole(loaded: Reads, days: Sequence[str]) -> str | None:
    started = False
    for day in days[:-1]:
        if day in loaded:
            started = True
        elif started:
            return day
    return None


def gap_start(
    daily: dg.DailyPartitionsDefinition, loaded: Loaded, days: Sequence[str]
) -> str | None:
    """The earliest gap across tables before today. If the read of the
    preceding day stopped short, resume there to finish it first."""
    starts: list[str] = []
    for reads in loaded.values():
        hole = _first_hole(reads, days)
        if hole is None:
            continue
        before = days[days.index(hole) - 1]
        starts.append(hole if complete_days(daily, reads, [before]) else before)
    return min(starts, default=None)


def gap_free(
    record: LoadRecord,
    daily: dg.DailyPartitionsDefinition,
    span: tuple[str, str],
    loading: Mapping[dg.AssetKey, bool],
) -> bool:
    """Whether every windowed table has all prior days completely read."""
    first, last = span
    days = daily.get_partition_keys()
    for key, loads in loading.items():
        need = {d for d in days if d < (first if loads else last)}
        reads = day_reads(record, key)
        if not need <= complete_days(daily, reads, need):
            return False
        if not loads and last not in reads:
            return False
    return True


@dataclass(frozen=True)
class Days:
    """A source's daily partitions, the days each plain run reads again,
    its windowed tables, the most days one backfill or catch-up run takes,
    and the windowed tables only the weekly audit reads."""

    daily: dg.DailyPartitionsDefinition
    rerun_days: int
    windowed: Mapping[str, dg.AssetKey]
    days_per_run: int = DAYS_PER_RUN
    weekly: frozenset[dg.AssetKey] = frozenset()


class NeedsHistory(Exception):
    """A plain run of days the load should read as a history load."""


def catch_up(
    record: LoadRecord,
    days: Days,
    keys: Iterable[dg.AssetKey],
    now: datetime,
) -> tuple[str, str]:
    """The first and last day a plain run reads: from ``rerun_days`` before
    the last day every table in ``keys`` has loaded, or from an earlier day a
    table still needs (``gap_start``), through today. Raises NeedsHistory when a
    table has never loaded a day, or when that span is more than
    ``days_per_run`` days besides the ones read again. A table only the
    weekly audit reads is days behind by design, so it sets the span only
    when no other table is in ``keys``; it is read over the others' span."""
    keys = tuple(keys)
    keys = tuple(key for key in keys if key not in days.weekly) or keys
    loaded = loaded_days(record, keys)
    if not loaded or not all(loaded.values()):
        raise NeedsHistory("has never loaded its days")
    last = min(max(partitions) for partitions in loaded.values())
    every = days.daily.get_partition_keys(current_time=now)
    missing = sum(1 for day in every if day > last)
    if missing > days.days_per_run:
        raise NeedsHistory(f"is {missing} days behind")
    first = every[max(0, bisect_right(every, last) - 1 - days.rerun_days)]
    hole = gap_start(days.daily, loaded, every)
    if hole is not None and hole < first:
        span = sum(1 for day in every if day >= hole)
        if span > days.days_per_run + days.rerun_days + 1:
            raise NeedsHistory(f"has not read all of {hole}, {span} days ago")
        first = hole
    return first, every[-1]


def run_window(
    context: dg.AssetExecutionContext, started: datetime
) -> tuple[datetime, datetime]:
    """What a run of days reads: its days up to its start, from ``READ_FROM``
    on when an incremental refresh names it."""
    partitions = context.partition_time_window
    start = partitions.start.astimezone(UTC)
    if (resumed := context.run.tags.get(READ_FROM)) is not None:
        start = max(start, datetime.fromisoformat(resumed))
    return start, min(partitions.end.astimezone(UTC), started)


def catch_up_window(
    daily: dg.DailyPartitionsDefinition, span: tuple[str, str], started: datetime
) -> tuple[datetime, datetime]:
    """What a plain run reads: whole days from ``span``'s first to its start."""
    first = daily.time_window_for_partition_key(span[0]).start
    end = min(daily.time_window_for_partition_key(span[1]).end, started)
    return first.astimezone(UTC), end.astimezone(UTC)
