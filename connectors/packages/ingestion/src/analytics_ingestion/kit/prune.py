"""Delete rows of a windowed table that its companion snapshot no longer lists."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime

from dlt.common.destination.exceptions import DestinationUndefinedEntity
from dlt.common.schema.utils import get_nested_tables
from dlt.destinations.sql_client import SqlClientBase
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.tables import Table

# The reviewed job that confirms a source table is empty (ADR 0103).
CONFIRM_JOB = "source_table_empty"
# How a load says it refused because of one, for a tool to offer that job.
EMPTIED = "source_emptied"


class PruneRefused(ValueError):
    """A key listing that would delete a whole population. ``facts`` names the
    table when it lists nothing at all, which ``CONFIRM_JOB`` can confirm."""

    def __init__(self, listing: Listing, listed: int) -> None:
        source, table = listing.source, listing.table.name
        emptied = {"refusal_kind": EMPTIED, "source": source, "table": table}
        self.facts: dict[str, str] = {} if listed else emptied
        step = (
            f"It lists nothing. Check the account. If {table} really is empty at the "
            f"source, confirm it with the {CONFIRM_JOB} job: preview source {source}, "
            f"table {table}, then apply that preview."
            if not listed
            else f"It lists {listed} keys, none of them loaded. Verify the account "
            "and full ID list before retrying."
        )
        super().__init__(
            f"{source}: {listing.snapshot} could remove all eligible {table} rows in a "
            f"population. Nothing pruned. {step}"
        )


@dataclass(frozen=True)
class Listing:
    """``snapshot``, every key ``source`` has now of its windowed ``table``."""

    source: str
    table: Table
    snapshot: str


@dataclass(frozen=True)
class _Relations:
    """The tables a prune touches, by the names the warehouse knows."""

    root: str
    listed: str
    keys: tuple[str, ...]
    changed: str
    # Each existing child's name and relation. dlt creates one only once a row
    # needs it, and a statement that fails would end a DuckDB transaction, so
    # no statement inside one may name a child that is not there.
    children: tuple[tuple[str, str], ...]
    row_id: str
    root_id: str

    def of_root(self, predicate: str) -> str:
        """The rows of a child whose root row matches ``predicate``."""
        return (
            f"{self.root_id} in (select {self.row_id} from {self.root} "
            f"where {predicate})"
        )


def _exists(client: SqlClientBase[object], relation: str) -> bool:
    try:
        _ = client.execute_sql(f"select 1 from {relation} limit 1")
    except DestinationUndefinedEntity:
        return False
    return True


def _relations(
    pipeline: Pipeline, client: SqlClientBase[object], listing: Listing
) -> _Relations:
    table, snapshot = listing.table, listing.snapshot
    named = pipeline.default_schema.naming.normalize_identifier
    if table.window_field is None:
        raise ValueError(f"{snapshot} prunes {table.name}, which is not windowed")
    return _Relations(
        client.make_qualified_table_name(named(table.name)),
        client.make_qualified_table_name(named(snapshot)),
        tuple(client.escape_column_name(named(key)) for key in table.primary_key),
        client.escape_column_name(named(table.window_field)),
        tuple(
            (child, relation)
            for child in table.nested
            if _exists(client, relation := client.make_qualified_table_name(child))
        ),
        client.escape_column_name("_dlt_id"),
        client.escape_column_name("_dlt_root_id"),
    )


def _loaded(pipeline: Pipeline, table: str) -> bool:
    named = pipeline.default_schema.naming.normalize_identifier
    return named(table) in pipeline.default_schema.tables


def _count(
    client: SqlClientBase[object], relation: str, where: str = "true", *args: object
) -> int:
    rows: Sequence[Sequence[object]] | None = client.execute_sql(
        f"select count(*) from {relation} where {where}", *args
    )
    if not rows:
        raise ValueError(f"Could not count the rows of {relation}")
    return int(str(rows[0][0]))


def _delete(
    client: SqlClientBase[object], at: _Relations, predicate: str, began: datetime
) -> None:
    for _, child in at.children:
        _ = client.execute_sql(
            f"delete from {child} where {at.of_root(predicate)}", began
        )
    _ = client.execute_sql(f"delete from {at.root} where {predicate}", began)


def replace_empty_snapshot(
    pipeline: Pipeline, table: Table, end: datetime, load_ids: Sequence[str]
) -> None:
    """An empty read supplies no merge key to dlt's delete-insert. Remove
    only the prior copy at this exact stamp after the new read succeeded."""
    field = table.snapshot_field
    if field is None or not _loaded(pipeline, table.name):
        return
    named = pipeline.default_schema.naming.normalize_identifier
    with pipeline.sql_client() as client:
        relation = client.make_qualified_table_name(named(table.name))
        stamp = client.escape_column_name(named(field))
        if not _exists(client, relation):
            return
        # dlt omits empty tables from counts. A missing trace also omits
        # counts, so never delete rows written by this run.
        where = f"{stamp} = %s"
        if load_ids:
            loaded = client.escape_column_name("_dlt_load_id")
            params = ", ".join("%s" for _ in load_ids)
            where += f" and {loaded} not in ({params})"
        # SQL records can produce children not known to the manifest. A
        # delete-insert merge propagates the root row ID to every level.
        children = get_nested_tables(
            pipeline.default_schema.tables, named(table.name), include_self=False
        )
        row = client.escape_column_name("_dlt_id")
        root = client.escape_column_name("_dlt_root_id")
        selected = f"select {row} from {relation} where {where}"
        with client.begin_transaction():
            for child in reversed(children):
                name = child.get("name")
                if not name:
                    raise ValueError("Cannot identify a nested snapshot table")
                target = client.make_qualified_table_name(name)
                _ = client.execute_sql(
                    f"delete from {target} where {root} in ({selected})", end, *load_ids
                )
            _ = client.execute_sql(
                f"delete from {relation} where {where}", end, *load_ids
            )


def prune(pipeline: Pipeline, listing: Listing, began: datetime) -> None:
    """Remove children and parents absent from a full ID list, keeping new edits.

    A completed list may still be empty or belong to a different account.
    Stop before deleting anything if an entire existing population would go.
    """
    table = listing.table
    if not table.primary_key or (
        table.prune_scope is not None and table.prune_scope not in table.primary_key
    ):
        raise ValueError(f"Invalid prune key or scope for {table.name}")
    if not _loaded(pipeline, table.name):
        return
    named = pipeline.default_schema.naming.normalize_identifier
    with pipeline.sql_client() as client:
        at = _relations(pipeline, client, listing)
        columns = ", ".join(at.keys)
        gone = (
            f"{at.changed} < %s and ({columns}) not in "
            f"(select {columns} from {at.listed})"
        )
        matches = " and ".join(f"d.{key} = s.{key}" for key in at.keys)
        group = (
            f"group by d.{client.escape_column_name(named(table.prune_scope))} "
            if table.prune_scope is not None
            else ""
        )
        with client.begin_transaction():
            blocked = client.execute_sql(
                f"select 1 from {at.root} d left join {at.listed} s on {matches} "
                f"where d.{at.changed} < %s {group}"
                f"having count(*) > 0 and count(s.{at.keys[0]}) = 0 limit 1",
                began,
            )
            if blocked is None or blocked:
                listed = _count(client, at.listed)
                raise PruneRefused(listing, listed)
            _delete(client, at, gone, began)


def _emptied(
    client: SqlClientBase[object], at: _Relations, table: str, began: datetime
) -> dict[str, int]:
    """The rows an emptied ``table`` still holds, by table: what goes. Refuses
    while its listing has a row."""
    if (listed := _count(client, at.listed)) > 0:
        raise ValueError(
            f"The source still lists {listed} rows of {table}, so it is not "
            "empty. Nothing was deleted. Run its load again instead."
        )
    old = f"{at.changed} < %s"
    counts = {table: _count(client, at.root, old, began)}
    for name, child in at.children:
        counts[name] = _count(client, child, at.of_root(old), began)
    return counts


def preview_emptied(
    pipeline: Pipeline, listing: Listing, began: datetime
) -> dict[str, int]:
    """The rows confirming that the table is empty would delete, by table,
    once its last listing holds none (ADR 0103). Changes nothing."""
    table = listing.table
    if not (_loaded(pipeline, table.name) and _loaded(pipeline, listing.snapshot)):
        raise ValueError(f"{table.name} has not loaded, so there is nothing to remove")
    with pipeline.sql_client() as client:
        at = _relations(pipeline, client, listing)
        counts = _emptied(client, at, listing.table.name, began)
    if not counts[table.name]:
        raise ValueError(f"{table.name} holds no rows, so there is nothing to remove")
    return counts


def delete_emptied(
    pipeline: Pipeline, listing: Listing, began: datetime, reviewed: Mapping[str, int]
) -> dict[str, int]:
    """Delete the rows of the table and its children that a person reviewed,
    and only while its listing, just read again, still holds none. Keeps the
    tables, and rows changed since ``began``. All or nothing."""
    with pipeline.sql_client() as client:
        at = _relations(pipeline, client, listing)
        with client.begin_transaction():
            counts = _emptied(client, at, listing.table.name, began)
            if counts != reviewed:
                raise ValueError(
                    "The preview's row counts changed. Nothing was deleted. "
                    "Preview again."
                )
            _delete(client, at, f"{at.changed} < %s", began)
    return counts
