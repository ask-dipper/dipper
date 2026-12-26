"""Source table declarations and their nested raw tables.

dlt creates a nested table only when a loaded row first needs it. A reader,
such as a staging model, needs the table to exist even when it is empty.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

import dlt
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.schema import DECIMAL_PRECISION, DECIMAL_SCALE

# A nested table's name to its ``(column, dlt type)`` pairs.
Nested = Mapping[str, Sequence[tuple[str, str]]]


@dataclass(frozen=True)
class Table:
    """One table a source can load. ``window_field`` None makes it a snapshot."""

    name: str
    primary_key: tuple[str, ...]
    window_field: str | None
    description: str
    parent: str | None = None
    # Tables dlt nests under this one, such as ``products__variants``.
    nested: Nested = field(default_factory=dict[str, Sequence[tuple[str, str]]])
    # The windowed table whose every key this snapshot lists.
    prunes: str | None = None
    # Refuse complete deletion independently for each value of this key.
    prune_scope: str | None = None
    # A retained snapshot replaces this window-end stamp even on an empty retry.
    snapshot_field: str | None = None

    def __post_init__(self) -> None:
        if self.prunes is not None and self.windowed:
            raise ValueError(f"{self.name}: only a snapshot can prune {self.prunes}")

    @property
    def windowed(self) -> bool:
        return self.window_field is not None


_DUCKDB_TYPES = {
    "text": "varchar",
    "timestamp": "timestamp with time zone",
    "date": "date",
    "bool": "boolean",
    "bigint": "bigint",
    "decimal": f"decimal({DECIMAL_PRECISION}, {DECIMAL_SCALE})",
    "json": "json",
}
_SNOWFLAKE_TYPES = {
    "text": "varchar",
    "timestamp": "timestamp_tz",
    "date": "date",
    "bool": "boolean",
    "bigint": "number(19, 0)",
    "decimal": f"number({DECIMAL_PRECISION}, {DECIMAL_SCALE})",
    "json": "variant",
}
_DLT_CHILD_COLUMNS = ("_dlt_root_id", "_dlt_parent_id", "_dlt_list_idx", "_dlt_id")


def ensure_nested_tables(pipeline: Pipeline, tables: Nested) -> None:
    """Create each of ``tables`` (name to its ``(column, dlt type)`` pairs)
    that does not exist, with the columns dlt would have created: the declared
    ones, then dlt's own for a nested table. A later load finds the table and
    fills it."""
    snowflake = isinstance(pipeline.destination, dlt.destinations.snowflake)
    types = _SNOWFLAKE_TYPES if snowflake else _DUCKDB_TYPES
    with pipeline.sql_client() as client:
        for table, columns in tables.items():
            declared = [
                f"{client.escape_column_name(name)} {types[data_type]}"
                for name, data_type in columns
            ]
            dlt_columns = [
                f"{client.escape_column_name(name)} "
                f"{types['bigint'] if name == '_dlt_list_idx' else types['text']}"
                for name in _DLT_CHILD_COLUMNS
            ]
            client.execute_sql(
                f"create table if not exists {client.make_qualified_table_name(table)} "
                f"({', '.join([*declared, *dlt_columns])})"
            )
