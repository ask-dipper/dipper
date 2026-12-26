"""Check raw tables a person copied from another pipeline, before the days
they hold count as loaded (ADR 0110).

A load merges on a table's primary key and finds nested rows by dlt's row
ids, so a copy a load can continue from has columns that take what the source
loads (``kit.copied_columns``), one row per key and row id, and each nested
row under the parent and root it names.
``check`` reads the warehouse and changes nothing.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date
from zoneinfo import ZoneInfo

import dlt
from dlt.common.destination import TDestinationReferenceArg
from dlt.common.normalizers.naming.snake_case import NamingConvention
from dlt.common.schema.typing import TColumnSchema, TTableSchemaColumns
from dlt.destinations.sql_client import SqlClientBase

from analytics_ingestion.kit.add_columns import job_client
from analytics_ingestion.kit.copied_columns import (
    Shape,
    by_name,
    differences,
    with_duckdb_types,
    with_snowflake_lengths,
)
from analytics_ingestion.kit.tables import Table

ROOT_COLUMNS = ("_dlt_id", "_dlt_load_id")
NESTED_COLUMNS = ("_dlt_id", "_dlt_parent_id", "_dlt_root_id", "_dlt_list_idx")


@dataclass
class Checked:
    """What the copied tables hold: rows by raw table, the declared nested
    tables that are not there, the days asked for in which a table has no row,
    what could not be checked, and what stops a load from continuing."""

    rows: dict[str, int] = field(default_factory=dict[str, int])
    absent: list[str] = field(default_factory=list[str])
    empty_days: dict[str, list[str]] = field(default_factory=dict[str, list[str]])
    # "columns" for a table whose source declares none, "days" for one whose
    # window column does not hold dates or timestamps.
    unchecked: dict[str, list[str]] = field(default_factory=dict[str, list[str]])
    problems: list[str] = field(default_factory=list[str])

    def unread(self, table: str, what: str) -> None:
        self.unchecked.setdefault(table, []).append(what)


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

    def day(self, column: str, hint: TColumnSchema, zone: ZoneInfo) -> str:
        """The day of ``zone`` a timestamp ``column`` falls on; a date's own. A
        timestamp without a time zone is UTC, as a load writes it."""
        if hint.get("data_type") == "date":
            return column
        if self.snowflake:
            return f"cast(convert_timezone('{zone.key}', {column}) as date)"
        # The same instant for either kind, whatever the session's time zone.
        instant = f"make_timestamptz(epoch_us({column}))"
        return f"cast(timezone('{zone.key}', {instant}) as date)"


def check(
    where: tuple[TDestinationReferenceArg, str],
    tables: Collection[Table],
    declared: Mapping[str, TTableSchemaColumns],
    days: tuple[Collection[str], ZoneInfo],
) -> Checked:
    """What ``tables`` hold in dataset ``where[1]``, against what their source
    declares, and which of ``days`` have no row."""
    destination, dataset = where
    # Named as dlt stores them: a SQL table's own names may be in camel case.
    tables = [_as_stored(table) for table in tables]
    names = [name for table in tables for name in (table.name, *table.nested)]
    client = job_client(
        destination, dataset, {name: declared.get(name, {}) for name in names}
    )
    found = Checked()
    # Given the schema, the dataset reads none from the destination.
    sql = dlt.dataset(destination, dataset, client.schema).sql_client
    # As the destination spells them: names that differ only in case must not merge.
    with client:
        stored = dict(client.get_storage_tables(names))
    with sql:
        at = _Open(sql, isinstance(destination, dlt.destinations.snowflake))
        for table in tables:
            columns = stored.get(table.name) or {}
            if not columns:
                found.problems.append(f"{table.name} is not in {dataset}")
                continue
            wanted = declared.get(table.name, {})
            if not wanted:
                found.unread(table.name, "columns")
            shape = Shape(wanted, table.primary_key, ROOT_COLUMNS)
            if _fits(found, at, (table.name, shape), columns):
                identified = _root(found, at, table, wanted)
                _days(found, at, (table, by_name(columns)), days)
                sound = {table.name} if identified else set[str]()
                for name in sorted(table.nested):
                    shape = Shape(declared.get(name, {}), (), NESTED_COLUMNS)
                    held = stored.get(name) or {}
                    if _nested(found, at, (name, shape, held), (table, sound)):
                        sound.add(name)
    return found


def _as_stored(table: Table) -> Table:
    # A path, since a field of a nested object is stored as object__field.
    named = NamingConvention().normalize_path
    return replace(
        table,
        name=named(table.name),
        primary_key=tuple(named(key) for key in table.primary_key),
        window_field=named(table.window_field) if table.window_field else None,
    )


def _fits(
    found: Checked, at: _Open, table: tuple[str, Shape], stored: TTableSchemaColumns
) -> bool:
    """Whether a load can go on writing to the table's ``stored`` columns."""
    name, shape = table
    if at.snowflake:
        described = at.rows(f"describe table {at.relation(name)}")
        stored = with_snowflake_lengths(stored, described)
    else:
        described = at.rows(f"describe {at.relation(name)}")
        stored = with_duckdb_types(stored, described)
    missing, wrong = differences(shape, stored, upper_case=at.snowflake)
    if missing:
        found.problems.append(f"{name} lacks {', '.join(missing)}")
    if wrong:
        found.problems.append(f"{name}: {'; '.join(wrong)}")
    return not (missing or wrong)


def _root(
    found: Checked, at: _Open, table: Table, declared: TTableSchemaColumns
) -> bool:
    """Check a root table's rows; whether each has a row id of its own."""
    identified = _identified(found, at, table.name)
    if table.primary_key:
        _ = _unique(found, at, table.name, table.primary_key)
        # A key part a source declares nullable, such as a visit's country, may be.
        always = [
            key
            for key in table.primary_key
            if not declared.get(key, {}).get("nullable")
        ]
        _ = _filled(found, at, table.name, always)
    return identified


def _identified(found: Checked, at: _Open, table: str) -> bool:
    """Count ``table``'s rows; whether each has a ``_dlt_id`` of its own. A
    merge deletes by it, so a shared one takes another row along."""
    found.rows[table] = at.number(f"select count(*) from {at.relation(table)}")
    filled = _filled(found, at, table, ("_dlt_id",))
    return filled and _unique(found, at, table, ("_dlt_id",))


def _unique(found: Checked, at: _Open, table: str, columns: Sequence[str]) -> bool:
    keys = ", ".join(at.column(name) for name in columns)
    repeated = at.number(
        f"select count(*) from (select 1 as one from {at.relation(table)} "
        f"group by {keys} having count(*) > 1) as repeated"
    )
    if repeated:
        named = ", ".join(columns)
        found.problems.append(f"{table} repeats {repeated} values of {named}")
    return not repeated


def _filled(found: Checked, at: _Open, table: str, columns: Sequence[str]) -> bool:
    """Refuse rows with none of a value a merge matches on: it would leave the
    old row beside the new one."""
    if not columns:
        return True
    blank = " or ".join(f"{at.column(name)} is null" for name in columns)
    query = f"select count(*) from {at.relation(table)} where {blank}"
    if missing := at.number(query):
        found.problems.append(
            f"{table} has {missing} rows without {', '.join(columns)}"
        )
    return not missing


def _parent(name: str, table: Table) -> str:
    """The table ``name`` nests under: the longest other name it starts with."""
    above = [other for other in table.nested if name.startswith(f"{other}__")]
    return max(above, key=len, default=table.name)


def _nested(
    found: Checked,
    at: _Open,
    copied: tuple[str, Shape, TTableSchemaColumns],
    above: tuple[Table, Collection[str]],
) -> bool:
    """Check a nested table; whether each of its rows has a row id of its own.
    ``above`` is its root table and the tables checked so far whose rows do: in
    order of name, a table comes after the one it nests under."""
    (name, shape, stored), (root, sound) = copied, above
    if not stored:
        # A pipeline may make one only once a row needs it, or keep these rows
        # in another shape: a person must say.
        found.absent.append(name)
        return False
    if not _fits(found, at, (name, shape), stored):
        return False
    identified = _identified(found, at, name)
    parent = _parent(name, root)
    if parent in sound:
        under = "_dlt_id" if parent == root.name else "_dlt_root_id"
        _linked(found, at, name, (parent, under))
    elif parent in found.absent and found.rows[name]:
        found.problems.append(f"{name} has rows, but {parent} is missing")
    return identified


def _linked(found: Checked, at: _Open, name: str, above: tuple[str, str]) -> None:
    """Each row of ``name`` nests under a row of the table ``above`` and names
    that row's root, which ``above`` holds in its second part. A merge deletes
    nested rows by their root, so a crossed one goes or stays with the wrong
    row. The parent's own link is checked, so one join finds both faults. Its
    row ids don't repeat, so the join adds no rows."""
    parent, under = above
    row, link, root = (
        at.column(column) for column in ("_dlt_id", "_dlt_parent_id", "_dlt_root_id")
    )
    [(orphans, crossed)] = at.rows(
        f"select count_if(held.{row} is null), count_if(held.{row} is not null "
        f"and child.{root} is distinct from held.{at.column(under)}) "
        f"from {at.relation(name)} as child left join {at.relation(parent)} as held "
        f"on held.{row} = child.{link}"
    )
    if orphans:
        found.problems.append(
            f"{name} has {orphans} rows whose _dlt_parent_id is no row of {parent}"
        )
    if crossed:
        found.problems.append(
            f"{name} has {crossed} rows whose _dlt_root_id is not the root of "
            f"their row in {parent}"
        )


def _days(
    found: Checked,
    at: _Open,
    table: tuple[Table, TTableSchemaColumns],
    days: tuple[Collection[str], ZoneInfo],
) -> None:
    """The days without a row, for a table whose window column holds dates or
    timestamps. A quiet day is normal, so this is for a person to read."""
    (declared, columns), (wanted, zone) = table, days
    window = declared.window_field or ""
    hint = columns.get(window, {})
    if hint.get("data_type") not in ("date", "timestamp"):
        found.unread(declared.name, "days")
        return
    day = at.day(at.column(window), hint, zone)
    held = at.rows(f"select distinct {day} from {at.relation(declared.name)}")
    present = {str(row[0]) for row in held if isinstance(row[0], date)}
    found.empty_days[declared.name] = sorted(set(wanted) - present)
