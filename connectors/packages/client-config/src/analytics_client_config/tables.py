"""The tables a SQL connection's settings name, and how client.yaml's reader
parses each."""

import re
from dataclasses import dataclass, replace
from typing import cast

from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules

_COLUMN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


@dataclass(frozen=True)
class SqlFilter:
    """A single equality, never a SQL expression."""

    column: str
    equals: str


@dataclass(frozen=True)
class SqlSnapshot:
    """Replace a selection or keep the history of complete reads."""

    keep_history: bool = False
    schedule: Refresh | None = None
    columns: tuple[str, ...] | None = None
    row_filter: SqlFilter | None = None


@dataclass(frozen=True)
class SqlWindowedTable:
    """Merge a window on its key, optionally pruning deleted rows by key."""

    window_column: str
    primary_key: tuple[str, ...]
    prune_deletes: bool = True
    schedule: Refresh | None = None

    def __post_init__(self) -> None:
        if not self.primary_key:
            raise ValueError("A windowed SQL table needs a nonempty primary_key")


type SqlTable = SqlSnapshot | SqlWindowedTable


def _table_rules(table: SqlTable, rules: Rules) -> Rules:
    """Only a windowed table has audits. Its weekly audit lists current keys."""
    if isinstance(table, SqlSnapshot):
        return replace(rules, audits=())
    if not table.prune_deletes:
        return replace(rules, audits=tuple(a for a in rules.audits if a != "weekly"))
    return rules


def sql_table(reader: Reader, rules: Rules | None = None) -> SqlTable:
    """Parse the load settings before deciding which audits can be timed."""
    schedule = ("schedule",) if rules is not None else ()
    window = ("window_column", "primary_key", "prune_deletes")
    snapshot = ("keep_history", "columns", "row_filter")
    reader.only(*window, *snapshot, *schedule)
    if any(reader.has(key) for key in snapshot) or not any(
        reader.has(key) for key in window
    ):
        reader.only(*snapshot, *schedule)
        keep_history = reader.boolean("keep_history", False)
        if keep_history:
            reader.only("keep_history", *schedule)
        table: SqlTable = SqlSnapshot(
            keep_history=keep_history,
            columns=_columns(reader, "columns") if reader.has("columns") else None,
            row_filter=_filter(reader.child("row_filter"))
            if reader.has("row_filter")
            else None,
        )
    else:
        table = _windowed_table(reader)
    if rules is None or not reader.has("schedule"):
        return table
    return replace(table, schedule=_table_rules(table, rules).schedule(reader))


def _filter(reader: Reader) -> SqlFilter:
    reader.only("column", "equals")
    return SqlFilter(reader.text("column", _COLUMN), reader.text("equals"))


def _columns(reader: Reader, key: str) -> tuple[str, ...]:
    value = reader.raw(key)
    if not isinstance(value, list) or not value:
        raise reader.error("must be a nonempty list of column names", key)
    columns = cast(list[object], value)
    if not all(isinstance(c, str) and _COLUMN.fullmatch(c) for c in columns):
        raise reader.error(f"columns must match {_COLUMN.pattern}", key)
    names = tuple(cast(list[str], columns))
    if key == "columns" and len(set(names)) != len(names):
        raise reader.error("names a column twice", key)
    return names


def _windowed_table(reader: Reader) -> SqlWindowedTable:
    return SqlWindowedTable(
        reader.text("window_column", _COLUMN),
        _columns(reader, "primary_key"),
        prune_deletes=reader.boolean("prune_deletes", True),
    )
