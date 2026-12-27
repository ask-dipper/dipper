"""Validate snapshot selection against reflection before dlt plans a read."""

import sqlalchemy as sa
from analytics_client_config import SqlSnapshot
from dlt.common.normalizers.naming.snake_case import NamingConvention
from dlt.sources.sql_database.schema_types import default_table_adapter

_NAMING = NamingConvention()


def selection(table: sa.Table, spec: SqlSnapshot) -> sa.ColumnElement[bool] | None:
    """Keep the bound condition even when its column isn't in the result."""
    if spec.columns is None and spec.row_filter is None:
        return None
    if spec.keep_history:
        raise ValueError("Snapshot selection conflicts with keep_history")
    names = tuple(table.c.keys()) if spec.columns is None else spec.columns
    if not names:
        raise ValueError(f"{table.fullname} needs columns")
    seen: set[str] = set()
    for name in names:
        if name not in table.c:
            raise ValueError(f"{table.fullname} has no column {name}")
        raw = _NAMING.normalize_identifier(name)
        if raw in seen or raw.startswith("_dlt_"):
            raise ValueError(f"{table.fullname} column {name} conflicts in raw")
        seen.add(raw)
    where = spec.row_filter
    if where is None:
        return None
    if where.column not in table.c:
        raise ValueError(f"{table.fullname} has no column {where.column}")
    column = table.c[where.column]
    if not isinstance(column.type, sa.String):
        raise ValueError(f"{table.fullname} row_filter needs a text column")
    return column == where.equals


def project(table: sa.Table, spec: SqlSnapshot) -> None:
    """Narrow both dlt's reflected schema and its SELECT, not the returned rows."""
    if spec.columns is not None:
        default_table_adapter(table, list(spec.columns))
