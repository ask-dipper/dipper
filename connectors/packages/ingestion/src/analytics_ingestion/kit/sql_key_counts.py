"""Count how often a candidate merge key repeats in one range of a SQL table.

A windowed table merges on its key, so distinct rows that share one collapse
into a single raw row. This reads the range once, as one grouped query, and
only counts leave the source: never a key or another value of a row.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import cast

import sqlalchemy as sa
from analytics_client_config import SqlSnapshot
from sqlalchemy.exc import NoSuchTableError

from analytics_ingestion.kit.sql import Database, bounds
from analytics_ingestion.kit.sql_selection import selection


@dataclass(frozen=True)
class Candidate:
    """The key a table might merge on, and the range to check it in: the rows
    a load of ``window`` would read, with days of ``time_zone``."""

    table: str
    primary_key: tuple[str, ...]
    window_column: str
    window: tuple[datetime, datetime]
    time_zone: str


@dataclass(frozen=True)
class KeyCounts:
    """``groups`` counts each key once, a null part being a value like any
    other. ``excess_rows`` are the rows beyond the first of each group, exact
    copies and distinct facts alike; ``colliding_groups`` have any."""

    input_rows: int
    null_key_rows: int
    groups: int
    excess_rows: int
    colliding_groups: int


def count_keys(database: Database, candidate: Candidate) -> KeyCounts:
    table = _reflected(database, candidate)
    query = _counts(table, candidate, database)
    with database.engine.connect() as connection:
        found = cast(tuple[int, ...], tuple(connection.execute(query).one()))
    # Snowflake sums integers as decimals.
    rows, missing, groups, colliding = map(int, found)
    return KeyCounts(
        input_rows=rows,
        null_key_rows=missing,
        groups=groups,
        excess_rows=rows - groups,
        colliding_groups=colliding,
    )


def _reflected(database: Database, candidate: Candidate) -> sa.Table:
    name = f"{database.schema}.{candidate.table}"
    try:
        table = sa.Table(
            candidate.table,
            sa.MetaData(),
            schema=database.schema,
            autoload_with=database.engine,
            resolve_fks=False,
        )
    except NoSuchTableError:
        raise ValueError(f"There is no table {name} the connection can read") from None
    for column in (*candidate.primary_key, candidate.window_column):
        if column not in table.c:
            raise ValueError(f"{name} has no column {column}")
    return table


def _counts(
    table: sa.Table, candidate: Candidate, database: Database
) -> sa.Select[tuple[int, int, int, int]]:
    read_by = table.c[candidate.window_column]
    start, end = bounds(
        database.type_adapter(read_by.type), *candidate.window, candidate.time_zone
    )
    keys = [table.c[key] for key in candidate.primary_key]
    unknown = sa.or_(*(key.is_(None) for key in keys))
    spec = database.tables.get(candidate.table)
    conditions = [read_by >= start, read_by < end]
    if isinstance(spec, SqlSnapshot):
        predicate = selection(table, spec)
        if spec.columns is not None and not set(candidate.primary_key) <= set(
            spec.columns
        ):
            raise ValueError(
                "primary_key includes a column not selected for this snapshot"
            )
        if predicate is not None:
            conditions.append(predicate)
    grouped = (
        sa.select(
            sa.func.count().label("row_count"),
            sa.func.max(sa.case((unknown, 1), else_=0)).label("is_null"),
        )
        .select_from(table)
        .where(*conditions)
        .group_by(*keys)
        .subquery("key_groups")
    )
    size, is_null = grouped.c.row_count, grouped.c.is_null

    def total(value: sa.ColumnElement[int]) -> sa.ColumnElement[int]:
        # An empty range has no groups to sum.
        return sa.func.coalesce(sa.func.sum(value), 0)

    return sa.select(
        total(size),
        total(sa.case((is_null == 1, size), else_=0)),
        sa.func.count(),
        total(sa.case((size > 1, 1), else_=0)),
    ).select_from(grouped)
