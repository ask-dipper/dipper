"""Publish one source's frozen Snowflake refresh with its attempt receipt.

The caller supplies a dedicated connection, immutable per-attempt staging and
a private control schema. All writers must use the same gate. Set up once,
before admitting workers. No DDL in a publication transaction.
"""

import hashlib
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol, Self


class Cursor(Protocol):
    def execute(self, sql: str, /) -> Self: ...
    def fetchall(self) -> Sequence[Sequence[object]]: ...


def _identifier(name: str) -> str:
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,200}", name):
        raise ValueError("Unsafe refresh identifier")
    return name


@dataclass(frozen=True)
class Relation:
    name: str
    key: str
    windowed: bool
    rows: int


@dataclass(frozen=True)
class _Batch:
    """The staged tables one attempt publishes, and the read they came from."""

    stage: str = ""
    tables: Sequence[Relation] = ()
    scope: Sequence[str] = ()

    def manifest(self, target: str) -> str:
        """Saved receipts hold this hash, so its input must never change shape."""
        tables = sorted((t.name, t.key, t.windowed, t.rows) for t in self.tables)
        identity = json.dumps([target, self.stage, self.scope, tables])
        return hashlib.sha256(identity.encode()).hexdigest()


@dataclass(frozen=True)
class Publication:
    cursor: Cursor
    control: str
    target: str

    def __post_init__(self) -> None:
        _identifier(self.control)
        _identifier(self.target)
        if self.control == self.target:
            raise ValueError("Separate control schema required")

    def install(self) -> None:
        """First install only. Never reset existing generations."""
        self.cursor.execute(
            f"create table {self.control}.attempts "
            "(token varchar, generation bigint, state varchar, manifest varchar)"
        )
        self.cursor.execute(
            f"create table {self.control}.writer as select 0::bigint as epoch"
        )

    def claim(self, token: str) -> str:
        return self._attempt(token, "claimed")

    def revoke(self, token: str) -> str:
        return self._attempt(token, "revoked")

    def publish(
        self,
        token: str,
        stage: str,
        tables: Sequence[Relation],
        *,
        scope: Sequence[str] = (),
    ) -> str:
        if _identifier(stage) in (self.control, self.target) or not tables:
            raise ValueError("Expected private staging and a nonempty manifest")
        if len({t.name for t in tables}) != len(tables):
            raise ValueError("Duplicate table")
        return self._attempt(token, "published", _Batch(stage, tables, scope))

    def _next_epoch(self) -> int:
        # Serialize first: even a cancellation before the claim must leave
        # a tombstone. Standard Snowflake tables do not enforce unique keys.
        sql = self.cursor.execute
        sql(f"update {self.control}.writer set epoch=epoch+1")
        [(epoch,)] = sql(f"select epoch from {self.control}.writer").fetchall()
        if not isinstance(epoch, int) or epoch <= 0:
            raise ValueError("Invalid writer epoch")
        return epoch

    def _attempt(self, token: str, action: str, batch: _Batch | None = None) -> str:
        if not re.fullmatch("[0-9a-f]{32}", token):
            raise ValueError("Invalid refresh token")
        batch = batch or _Batch()
        manifest = batch.manifest(self.target)
        sql = self.cursor.execute
        sql("begin transaction")
        try:
            epoch = self._next_epoch()
            ledger = f"{self.control}.attempts"
            rows = sql(
                f"select state,generation,manifest from {ledger} where token='{token}'"
            ).fetchall()
            if not rows:
                if action == "published":
                    raise ValueError("Unclaimed refresh")
                sql(f"insert into {ledger} values ('{token}',{epoch},'{action}',null)")
                result = action
            else:
                [(state, generation, receipt)] = rows
                if (
                    state == "published"
                    and action == "published"
                    and receipt != manifest
                ):
                    raise ValueError("Manifest differs from published receipt")
                if not isinstance(generation, int) or state not in (
                    "claimed",
                    "published",
                    "revoked",
                    "superseded",
                ):
                    raise ValueError("Invalid refresh receipt")
                result = str(state)
                if state == "claimed" and action != "claimed":
                    result = action
                    if action == "published":
                        if sql(
                            f"select 1 from {ledger} where generation>{generation} "
                            "and state='published' limit 1"
                        ).fetchall():
                            result = "superseded"
                        else:
                            self._write(batch.stage, batch.tables)
                    sql(
                        f"update {ledger} set state='{result}',manifest='{manifest}' "
                        f"where token='{token}'"
                    )
            sql("commit")
            return result
        except BaseException:
            sql("rollback")
            raise

    def _write(self, stage: str, tables: Sequence[Relation]) -> None:
        # One metadata query for the whole refresh. Uppercasing the catalog
        # columns instead of the input prevents Snowflake pruning the scan.
        schemas = (self.target, stage)
        names = ", ".join(f"'{s}'" for s in schemas + tuple(s.upper() for s in schemas))
        rows = self.cursor.execute(
            "select lower(table_schema),lower(table_name),lower(column_name),"
            "data_type,numeric_precision,numeric_scale,datetime_precision,"
            "character_maximum_length from information_schema.columns "
            f"where table_schema in ({names})"
        ).fetchall()
        layout: dict[tuple[str, str], dict[str, Sequence[object]]] = {}
        for schema, name, column, *kind in rows:
            fields = layout.setdefault((str(schema), str(name)), {})
            if str(column) in fields:
                raise ValueError("Ambiguous refresh column")
            fields[str(column)] = kind
        for table in tables:
            columns = layout.get((self.target, table.name))
            if not columns or columns != layout.get((stage, table.name)):
                raise ValueError(f"Schema mismatch for {table.name}")
            self._replace(stage, table, sorted(columns))

    def _replace(self, stage: str, table: Relation, columns: Sequence[str]) -> None:
        name = _identifier(table.name)
        key = _identifier(table.key)
        raw = f"{self.target}.{name}"
        batch = f"{stage}.{name}"
        sql = self.cursor.execute
        [(rows, keys)] = sql(
            f"select count(*), count(distinct {key}) from {batch}"
        ).fetchall()
        if rows != table.rows or rows != keys or (not table.windowed and not rows):
            raise ValueError(f"Unexpected row or key count for {name}")
        # Match by name, including dlt lineage columns. Fail closed on drift.
        fields = ", ".join(_identifier(c) for c in columns)
        predicate = (
            f" where {key} in (select {key} from {batch})" if table.windowed else ""
        )
        sql(f"delete from {raw}{predicate}")
        sql(f"insert into {raw} ({fields}) select {fields} from {batch}")
