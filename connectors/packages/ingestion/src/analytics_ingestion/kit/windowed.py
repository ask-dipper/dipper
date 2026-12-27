"""The orchestrator-agnostic interface of a source (ADR 0058).

A source is a ``WindowedSource``: a manifest of the tables it can load and
one entry point, ``load(source, env, (start, end), tables)``. Nothing here
knows about Dagster or any other scheduler; whoever calls ``load`` decides
which tables, which window and when.

* **Manifest.** A *windowed* table names the field that filters its rows.
  A *snapshot* table has no such field and is read in full. Either can
  have a primary key. The resource decides which rows a reread replaces.
  ``parent`` names the table a child is read through. When asked for the
  child alone, dlt reads the parent without storing it. A pruning snapshot
  lists all current keys of the windowed table it ``prunes`` (``kit.prune``).
* **Load.** ``read(env, start, end)`` returns a dlt source with one
  resource per table. A windowed resource reads ``[start, end)`` at the
  precision its API supports. A snapshot can use the window end to date
  a copy without filtering the rows it reads. ``load`` keeps
  the tables asked for (``with_resources``), describes each as its
  ``Table`` does, and writes them through ``kit.writes``. A table's declared
  ``nested`` tables, which dlt creates only once a row needs them, are
  created empty if no row has, so a reader finds them. There is no cursor,
  lookback or catch-up: reading a window twice is harmless.
* **Live refresh.** A consumer can pass a ``RefreshWindow`` instead of a pair
  of bounds (ADR 0118). The source can then check a shared prerequisite
  before extraction and report an incomplete read after saving confirmed
  tables. No partial read publishes source coverage.

``env`` selects the destination and settings files, as for every source
(``kit.runtime``).
"""

from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from analytics_client_config import (
    raw_dataset_name,
    raw_target_name,
)
from dlt.common.schema.utils import normalize_table_identifiers
from dlt.extract.source import DltSource
from dlt.pipeline.exceptions import PipelineStepFailed
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit import quota
from analytics_ingestion.kit.progress import attempt
from analytics_ingestion.kit.prune import Listing, prune
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.tables import Nested as Nested
from analytics_ingestion.kit.tables import Table as Table
from analytics_ingestion.kit.tables import ensure_nested_tables
from analytics_ingestion.kit.writes import open_writes, row_counts

Metadata = dict[str, str | int | list[str]]


@dataclass(frozen=True)
class RefreshWindow:
    """A caller may allow a live read to save independent tables if a
    related list is refused, and to retry a refused period from an earlier
    UTC instant. A plain pair of bounds never grants either permission."""

    window: tuple[datetime, datetime]
    retry_from: datetime | None = None


@dataclass(frozen=True)
class Hold:
    """Tables not to touch when a source cannot confirm a related list."""

    tables: frozenset[str]
    # Tables whose dated rows were confirmed but whose current list was not.
    unknown_lists: frozenset[str]
    reason: str


class Incomplete(Exception):
    """An incomplete refresh. Only the named tables were written."""

    def __init__(self, reason: str, saved: list[str], metadata: Metadata) -> None:
        super().__init__(reason)
        self.saved = saved
        self.metadata = metadata


@dataclass(frozen=True)
class InputCounts:
    """A dated list and, when confirmed, its companion snapshot. A wider
    read cannot give the count for just the requested window."""

    dated_rows: int
    dated_keys: int
    overlap_start: datetime | None = None
    snapshot_rows: int | None = None
    snapshot_keys: int | None = None
    shared_keys: int | None = None

    def facts(self) -> Metadata:
        period = "window" if self.overlap_start is None else "overlap"
        counts: Metadata = {
            f"{period}_rows": self.dated_rows,
            f"{period}_keys": self.dated_keys,
        }
        if self.overlap_start is not None:
            counts["overlap_start"] = self.overlap_start.isoformat()
        if self.snapshot_rows is not None:
            assert self.snapshot_keys is not None and self.shared_keys is not None
            counts.update(
                snapshot_rows=self.snapshot_rows,
                snapshot_keys=self.snapshot_keys,
                shared_keys=self.shared_keys,
            )
        return counts


@dataclass(frozen=True)
class WindowRead:
    """A ``DltSource`` together with the furthest UTC instant the read holds
    in full (ADR 0041), or ``None`` when no whole day in the window has ended."""

    source: DltSource
    coverage_end: datetime | None
    # Final after extraction. Absence means the reader did not measure this table.
    unread_listings: Mapping[str, int] = field(default_factory=dict[str, int])
    # Filled during extraction, without keys or customer data.
    inputs: Mapping[str, InputCounts] = field(default_factory=dict[str, InputCounts])
    # Before a live extract, check any prerequisite shared by the selection.
    prepare: Callable[[frozenset[str], datetime | None], Hold | None] | None = None


class Explained(Exception):
    """A load failed for a reason its source can say; ``facts`` holds it."""

    def __init__(self, message: str, facts: Mapping[str, str | int]) -> None:
        super().__init__(message)
        self.facts = facts


# Set in a read's environment while a person confirms that a table is empty
# (ADR 0103): every page must then hold its list, even an empty one.
CONFIRM_EMPTY = "ANALYTICS_CONFIRM_EMPTY"


@dataclass(frozen=True)
class WindowedSource:
    """A source's manifest and the function behind ``load``: ``read`` returns
    its resources for one window, both bounds UTC. ``name`` is as client.yaml
    lists the source: ``<source>.<connection>`` for one of several
    connections, such as ``bigquery.goodday``."""

    name: str
    tables: tuple[Table, ...]
    read: Callable[[Mapping[str, str], datetime, datetime], DltSource | WindowRead]
    # Says why dlt failed, for a source whose errors could show a secret.
    explain: Callable[[Mapping[str, str], PipelineStepFailed], Explained] | None = None

    # Optional population choice. Unmarked packages used the default (false).
    selection: tuple[str, bool] | None = None

    def __post_init__(self) -> None:
        names: set[str] = set()
        for table in self.tables:
            if table.name in names:
                raise ValueError(f"{self.name}: duplicate table {table.name}")
            names.add(table.name)
            if table.prunes is None:
                continue
            target = self.table(table.prunes)
            pair = f"{self.name}: {table.name} prunes {target.name}"
            if not target.windowed:
                raise ValueError(f"{pair}, which is not windowed")
            keys = set(target.primary_key)
            if not keys or keys != set(table.primary_key):
                raise ValueError(f"{pair} but does not list its primary key")

    def table(self, name: str) -> Table:
        for table in self.tables:
            if table.name == name:
                return table
        raise ValueError(f"{self.name} declares no table {name!r}")


def pipeline(source: str, env: Mapping[str, str]) -> Pipeline:
    """The dlt pipeline source ``source`` writes: named for its target, in
    the target's state folder, loading ``raw_<source>``. A source keeps no
    dlt state of its own, so nothing else names it."""
    name = raw_target_name(source)
    return target(env, name).pipeline(name, raw_dataset_name(source))


def _declare(read: DltSource, name: str) -> None:
    """Put resource ``name``'s declared table and nested tables in the
    schema the load starts from. dlt checks the schema contract against
    that schema, so a column a release newly declares then loads into a
    table whose columns are frozen, while an undeclared one still fails."""
    resource = read.resources[name]
    schema = read.schema
    table = normalize_table_identifiers(resource.compute_table_schema(), schema.naming)
    _ = schema.update_table(table)
    root = table.get("name") or name
    for nested in resource.compute_nested_table_schemas(root, schema.naming):
        _ = schema.update_table(normalize_table_identifiers(nested, schema.naming))


def utc_text(moment: datetime, offset: str = "Z") -> str:
    """``moment`` as most APIs take a window bound: UTC ISO 8601 in whole
    seconds, ending in ``offset``, ``Z`` or ``+00:00``."""
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S") + offset


def capture_day(zone: ZoneInfo) -> date:
    """Live snapshots show current values even during a historical read."""
    return datetime.now(zone).date()


def local_days(start: datetime, end: datetime, time_zone: str) -> tuple[date, date]:
    """The first and last calendar day ``[start, end)`` touches in
    ``time_zone``, for a source whose API reads whole days."""
    zone = ZoneInfo(time_zone)
    last = end - timedelta(microseconds=1)
    return start.astimezone(zone).date(), last.astimezone(zone).date()


def complete_day_end(
    first: date, last: date, time_zone: str, bound: datetime
) -> datetime | None:
    """UTC end of the latest day of ``time_zone`` in ``[first, last]`` that
    finished on or before ``bound``, or None when none has finished."""
    zone = ZoneInfo(time_zone)
    day = min(last, bound.astimezone(zone).date())
    while day >= first:
        day_end = datetime.combine(day + timedelta(days=1), time(), zone)
        if day_end <= bound:
            return day_end.astimezone(UTC)
        day -= timedelta(days=1)
    return None


def read_days(
    read: Callable[[tuple[date, date]], DltSource],
    start: datetime,
    end: datetime,
    time_zone: str,
) -> WindowRead:
    """``read`` of the days of ``time_zone``, the API's calendar, that
    ``[start, end)`` touches. A day-grain API answers a day that has not
    ended with partial numbers, so coverage reaches only the end of the last
    of those days that has finished, wherever the reporting zone is."""
    days = local_days(start, end, time_zone)
    ceiling = complete_day_end(*days, time_zone, min(end, datetime.now(UTC)))
    return WindowRead(read(days), ceiling)


def day_source(
    name: str,
    tables: tuple[Table, ...],
    read: Callable[[Mapping[str, str], tuple[date, date]], DltSource],
    time_zone: str,
) -> WindowedSource:
    """Adapt a reader of inclusive calendar days to the UTC window interface."""

    def window(env: Mapping[str, str], start: datetime, end: datetime) -> WindowRead:
        return read_days(lambda days: read(env, days), start, end, time_zone)

    return WindowedSource(name, tables, window)


def _coverage_metadata(opened: DltSource | WindowRead, end: datetime) -> Metadata:
    if not isinstance(opened, WindowRead):
        return {}
    ceiling = opened.coverage_end
    return {
        "coverage_end": "" if ceiling is None else min(ceiling, end).isoformat(),
        **{
            f"{table}_{name}": value
            for table, counts in opened.inputs.items()
            for name, value in counts.facts().items()
        },
    }


def coverage_end(metadata: Metadata, default: datetime) -> datetime | None:
    """The load's coverage ceiling from ``metadata``, ``None`` when no whole
    day completed, or ``default`` when the source sets no separate ceiling."""
    if "coverage_end" not in metadata:
        return default
    raw = str(metadata["coverage_end"])
    return None if not raw else min(default, datetime.fromisoformat(raw))


def read_facts(metadata: Metadata, table: str) -> Metadata:
    """The read evidence copied onto a table's materialization."""
    facts: Metadata = {
        "window_start": metadata["window_start"],
        "window_end": metadata["window_end"],
        "load_ids": metadata["load_ids"],
    }
    if "coverage_end" in metadata:
        facts["coverage_end"] = metadata["coverage_end"]
    if metadata.get(f"{table}_current_list") == "unknown":
        facts["current_list"] = "unknown"
        # Keep the dated read for resumption, but don't let another table's
        # later load use it to publish source coverage for an unknown list.
        facts["coverage_end"] = ""
    for name in (
        "overlap_start",
        "overlap_rows",
        "overlap_keys",
        "window_rows",
        "window_keys",
        "snapshot_rows",
        "snapshot_keys",
        "shared_keys",
    ):
        if (value := metadata.get(f"{table}_{name}")) is not None:
            facts[name] = value
    return facts


def table_counts(metadata: Metadata, name: str) -> Metadata:
    """The counts belonging to just this table's materialization."""
    counts: Metadata = {"dagster/row_count": metadata[f"{name}_rows"]}
    key = f"{name}_unread_listings"
    if key in metadata:
        counts["unread_listings"] = metadata[key]
    return counts


def _unread_listings(
    opened: DltSource | WindowRead, chosen: Collection[str]
) -> Metadata:
    if not isinstance(opened, WindowRead):
        return {}
    return {
        f"{name}_unread_listings": count
        for name, count in opened.unread_listings.items()
        if name in chosen
    }


def _utc_window(
    source: str, window: tuple[datetime, datetime]
) -> tuple[datetime, datetime]:
    """Compare instants, even when a clock change repeats a local hour."""
    start, end = window
    if start.utcoffset() is None or end.utcoffset() is None:
        raise ValueError(f"{source}: window bounds must be timezone-aware")
    start, end = start.astimezone(UTC), end.astimezone(UTC)
    if start >= end:
        raise ValueError(f"Window {start.isoformat()} .. {end.isoformat()} is empty")
    return start, end


def load(
    source: WindowedSource,
    env: Mapping[str, str],
    window: tuple[datetime, datetime] | RefreshWindow,
    tables: Collection[str] | None = None,
) -> Metadata:
    """Load ``tables`` (all by default) for ``window``, ``[start, end)``;
    the load's metadata: the window, rows per table and dlt load ids.
    A live refresh can raise Incomplete after saving independent tables."""
    try:
        return _load(source, env, window, tables)
    except PipelineStepFailed as error:
        if wait := quota.from_failure(error):
            raise wait from None
        if source.explain is None:
            raise
        raise source.explain(env, error) from None


def _prepare(
    opened: DltSource | WindowRead,
    window: tuple[datetime, datetime] | RefreshWindow,
    chosen: list[str],
) -> Hold | None:
    if (
        not isinstance(window, RefreshWindow)
        or not isinstance(opened, WindowRead)
        or opened.prepare is None
    ):
        return None
    return opened.prepare(frozenset(chosen), window.retry_from)


def _check_selection(opened: Pipeline, selection: tuple[str, bool]) -> None:
    """Bind the population to dlt state, including an uncommitted package.

    Never sync over pending work. With a fresh local folder restore the
    warehouse copy before deciding whether this is the first load.
    """
    key, requested = selection
    pending = opened.has_pending_data
    if not pending:
        opened.sync_destination()
        if opened.first_run:
            with opened.sql_client() as client:
                if client.has_dataset():
                    raise ValueError(
                        f"{opened.pipeline_name}: cannot verify {key} for an "
                        "existing dataset without its load state"
                    )
    # Recovery compares a first extract's snapshot with local state.
    # Even an unmarked default package must stay untouched until then.
    options = opened.state.get("sources", {}).get("read_selection", {})
    retained = pending or not opened.first_run
    if retained and options.get(key, False) is not requested:
        raise ValueError(
            f"{opened.pipeline_name}: {key} differs from retained data. "
            "Reconnect with the original choice to resume without deleting data."
        )


def _load(
    source: WindowedSource,
    env: Mapping[str, str],
    window: tuple[datetime, datetime] | RefreshWindow,
    tables: Collection[str] | None,
) -> Metadata:
    with attempt(source.name) as timing:
        bounds = window.window if isinstance(window, RefreshWindow) else window
        start, end = _utc_window(source.name, bounds)
        names = [table.name for table in source.tables] if tables is None else tables
        chosen = [source.table(name).name for name in names]
        opened = pipeline(source.name, env)
        timing.opening(pending=opened.has_pending_data)
        if source.selection is not None and opened.has_pending_data:
            _check_selection(opened, source.selection)
        writes = open_writes(opened)
        if source.selection is not None:
            # Recovery may discard a refused first extract. Sync now, so dlt
            # clears its orphaned schema before we save the selection.
            _check_selection(opened, source.selection)
            key, requested = source.selection
            with opened.managed_state() as state:
                options = state.setdefault("sources", {}).setdefault(
                    "read_selection", {}
                )
                options[key] = requested
        timing.recovered()
        began = datetime.now(UTC)
        window_read = source.read(env, start, end)
        hold = _prepare(window_read, window, chosen)
        if hold is not None:
            chosen = [name for name in chosen if name not in hold.tables]
            if not chosen:
                raise Incomplete(hold.reason, [], {})
        dlt_source = (
            window_read.source if isinstance(window_read, WindowRead) else window_read
        )
        read = dlt_source.with_resources(*chosen)
        for name in chosen:
            _ = read.resources[name].apply_hints(
                additional_table_hints={"description": source.table(name).description}
            )
            _declare(read, name)
        timing.writing(opened.collector)
        info = writes.run(read)
        timing.stage = "finalize"
        nested = {
            name: columns
            for table in chosen
            for name, columns in source.table(table).nested.items()
        }
        if nested:
            ensure_nested_tables(writes.pipeline, nested)
        for snapshot in chosen:
            if (pruned := source.table(snapshot).prunes) is not None:
                listing = Listing(source.name, source.table(pruned), snapshot)
                prune(writes.pipeline, listing, began)
        counts = {
            table: rows
            for table, rows in row_counts(writes.pipeline).items()
            if table in chosen
        }
        metadata: Metadata = {
            "window_start": start.isoformat(),
            "window_end": end.isoformat(),
            **_coverage_metadata(window_read, end),
            **_unread_listings(window_read, chosen),
            **{f"{table}_rows": counts.get(table, 0) for table in sorted(chosen)},
            "load_ids": list(info.loads_ids),
        }
        if hold is not None:
            for table in hold.unknown_lists.intersection(chosen):
                metadata[f"{table}_current_list"] = "unknown"
            raise Incomplete(hold.reason, chosen, metadata)
        return metadata
