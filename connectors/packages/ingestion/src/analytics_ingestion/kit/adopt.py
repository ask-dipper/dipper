"""Check raw tables a person copied from another pipeline, before the days
they hold count as loaded (ADR 0110).

A load merges on a table's primary key and finds nested rows by dlt's row
ids, so a copy a load can continue from has the declared columns and types,
dlt's own columns, one row per key and no nested row without its parent.
``check`` reads the warehouse and changes nothing.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from zoneinfo import ZoneInfo

import dlt
from dlt.common.destination import TDestinationReferenceArg
from dlt.common.schema.typing import TTableSchemaColumns
from dlt.destinations.sql_client import SqlClientBase

from analytics_ingestion.kit.add_columns import job_client, stored_tables
from analytics_ingestion.kit.tables import Table

ROOT_COLUMNS = ("_dlt_id", "_dlt_load_id")
NESTED_COLUMNS = ("_dlt_id", "_dlt_parent_id", "_dlt_root_id", "_dlt_list_idx")


@dataclass
class Checked:
    """What the copied tables hold: rows by raw table, the declared nested
    tables that are not there, the days asked for in which a table has no row,
    and what stops a load from continuing."""

    rows: dict[str, int] = field(default_factory=dict[str, int])
    absent: list[str] = field(default_factory=list[str])
    empty_days: dict[str, list[str]] = field(default_factory=dict[str, list[str]])
    problems: list[str] = field(default_factory=list[str])


@dataclass(frozen=True)
class _Open:
    """The open dataset, and whether it is on Snowflake."""

    sql: SqlClientBase[object]
    snowflake: bool

    def relation(self, table: str) -> str:
        return self.sql.make_qualified_table_name(table)

    def column(self, name: str) -> str:
        return self.sql.escape_column_name(name)

    def rows(self, query: str) -> Sequence[Sequence[object]]:
        return self.sql.execute_sql(query) or ()

    def number(self, query: str) -> int:
        return int(str(self.rows(query)[0][0]))

    def day(self, column: str, kind: str, zone: ZoneInfo) -> str:
        """The day of ``zone`` a timestamp ``column`` falls on; a date's own."""
        if kind == "date":
            return column
        if self.snowflake:
            return f"cast(convert_timezone('{zone.key}', {column}) as date)"
        return f"cast(timezone('{zone.key}', {column}) as date)"


def check(
    where: tuple[TDestinationReferenceArg, str],
    tables: Collection[Table],
    declared: Mapping[str, TTableSchemaColumns],
    days: tuple[Collection[str], ZoneInfo],
) -> Checked:
    """What ``tables`` hold in dataset ``where[1]``, against what their source
    declares, and which of ``days`` have no row."""
    destination, dataset = where
    names = [name for table in tables for name in (table.name, *table.nested)]
    client = job_client(
        destination, dataset, {name: declared.get(name, {}) for name in names}
    )
    found = Checked()
    # Given the schema, the dataset reads none from the destination.
    sql = dlt.dataset(destination, dataset, client.schema).sql_client
    stored = stored_tables(client, names)
    with sql:
        at = _Open(sql, isinstance(destination, dlt.destinations.snowflake))
        for table in tables:
            columns = stored.get(table.name) or {}
            if not columns:
                found.problems.append(f"{table.name} is not in {dataset}")
                continue
            wanted = declared.get(table.name, {})
            needed = (*ROOT_COLUMNS, *table.primary_key)
            if _columns_differ(found, table.name, (wanted, needed), columns):
                continue
            _root(found, at, table, wanted)
            _days(found, at, (table, columns), days)
            for name in table.nested:
                if not (held := stored.get(name)):
                    # A pipeline may make one only once a row needs it, or
                    # keep these rows in another shape: a person must say.
                    found.absent.append(name)
                else:
                    shape = (declared.get(name, {}), NESTED_COLUMNS)
                    if not _columns_differ(found, name, shape, held):
                        _nested(found, at, name, _parent(name, table))
    return found


def _columns_differ(
    found: Checked,
    table: str,
    wanted: tuple[TTableSchemaColumns, Sequence[str]],
    stored: TTableSchemaColumns,
) -> bool:
    declared, needed = wanted
    missing = sorted({*declared, *needed} - set(stored))
    changed = [
        f"{name} is {stored[name].get('data_type')}, not {hint.get('data_type')}"
        for name, hint in declared.items()
        if name in stored
        and hint.get("data_type") is not None
        and stored[name].get("data_type") != hint.get("data_type")
    ]
    if missing:
        found.problems.append(f"{table} lacks {', '.join(missing)}")
    if changed:
        found.problems.append(f"{table}: {'; '.join(changed)}")
    return bool(missing or changed)


def _root(
    found: Checked, at: _Open, table: Table, declared: TTableSchemaColumns
) -> None:
    relation = at.relation(table.name)
    found.rows[table.name] = at.number(f"select count(*) from {relation}")
    if not table.primary_key:
        return
    keys = [at.column(key) for key in table.primary_key]
    named = ", ".join(table.primary_key)
    repeated = at.number(
        f"select count(*) from (select 1 as one from {relation} "
        f"group by {', '.join(keys)} having count(*) > 1) as repeated"
    )
    if repeated:
        found.problems.append(f"{table.name} repeats {repeated} values of {named}")
    # A key part a source declares nullable, such as a visit's country, may be.
    always = [
        k for k in table.primary_key if declared.get(k, {}).get("nullable") is False
    ]
    if not always:
        return
    blank = " or ".join(f"{at.column(key)} is null" for key in always)
    if missing := at.number(f"select count(*) from {relation} where {blank}"):
        found.problems.append(
            f"{table.name} has {missing} rows without {', '.join(always)}"
        )


def _parent(name: str, table: Table) -> str:
    """The table ``name`` nests under: the longest other name it starts with."""
    above = [other for other in table.nested if name.startswith(f"{other}__")]
    return max(above, key=len, default=table.name)


def _nested(found: Checked, at: _Open, name: str, parent: str) -> None:
    relation, above = at.relation(name), at.relation(parent)
    row, link = at.column("_dlt_id"), at.column("_dlt_parent_id")
    found.rows[name] = at.number(f"select count(*) from {relation}")
    orphans = at.number(
        f"select count(*) from {relation} as child where not exists "
        f"(select 1 from {above} as parent where parent.{row} = child.{link})"
    )
    if orphans:
        found.problems.append(f"{name} has {orphans} rows without a row in {parent}")


def _days(
    found: Checked,
    at: _Open,
    table: tuple[Table, TTableSchemaColumns],
    days: tuple[Collection[str], ZoneInfo],
) -> None:
    """The days without a row, for a table whose raw filter field is a date or
    a timestamp. A quiet day is normal, so this is for a person to read."""
    (declared, columns), (wanted, zone) = table, days
    window = declared.window_field or ""
    kind = columns.get(window, {}).get("data_type")
    if kind not in ("date", "timestamp"):
        return
    day = at.day(at.column(window), kind, zone)
    held = at.rows(f"select distinct {day} from {at.relation(declared.name)}")
    present = {str(row[0]) for row in held if isinstance(row[0], date)}
    found.empty_days[declared.name] = sorted(set(wanted) - present)
