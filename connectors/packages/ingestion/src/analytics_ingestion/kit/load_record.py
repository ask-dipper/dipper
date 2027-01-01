"""Which days each raw table has loaded, in Postgres tables of our own (ADR 0123).

Any scheduler can use this module: it imports no orchestrator and reads none
of an orchestrator's tables. ``loaded_days`` has one row for each day of each
windowed table that a load has read, in part or in full, and how far into the
day the read got. ``snapshot_reads`` has one row for each snapshot table.

A day wrongly recorded as loaded is never read again, and a day wrongly left
out is only read once more. So every doubt leaves a day out:

* Callers record a day only after its rows are in the warehouse.
* Callers clear days before they delete the rows (``clearing``).
* A read that started partway through a day counts only when the record
  already reaches the point it started from.
* A shorter read never replaces a longer one.

It runs on Postgres in a stack, and on SQLite in this package's tests.
"""

from collections.abc import Callable, Generator, Iterable, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import cast

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.engine import Connection, Dialect, Engine
from sqlalchemy.schema import CreateSchema

SCHEMA = "load_record"
PASSWORD = "DAGSTER_POSTGRES_PASSWORD"
# Advisory locks: one process creates the tables at a time, and days are never
# imported while a deletion is clearing them.
_SETUP_LOCK = 5_801_220_001
_CLEAR_LOCK = 5_801_220_002
# Days written by one statement, well below each database's bound on values.
_BATCH = 100


class _Instant(sa.TypeDecorator[datetime]):
    """A UTC instant, also on SQLite, which stores no time zone."""

    impl = sa.DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(
        self, value: datetime | None, dialect: Dialect
    ) -> datetime | None:
        del dialect
        return None if value is None else value.astimezone(UTC)

    def process_result_value(
        self, value: datetime | None, dialect: Dialect
    ) -> datetime | None:
        del dialect
        if value is None:
            return None
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value


_METADATA = sa.MetaData(schema=SCHEMA)
_DAYS = sa.Table(
    "loaded_days",
    _METADATA,
    sa.Column("source", sa.Text, primary_key=True),
    # Empty for a source without named connections.
    sa.Column("connection", sa.Text, primary_key=True),
    sa.Column("table_name", sa.Text, primary_key=True),
    sa.Column("day", sa.Date, primary_key=True),
    sa.Column("read_through", _Instant, nullable=False),
    sa.Column("covers_through", _Instant),
    sa.Column("recorded_at", _Instant, nullable=False),
    sa.Column("run_id", sa.Text, nullable=False),
)
_SNAPSHOTS = sa.Table(
    "snapshot_reads",
    _METADATA,
    sa.Column("source", sa.Text, primary_key=True),
    sa.Column("connection", sa.Text, primary_key=True),
    sa.Column("table_name", sa.Text, primary_key=True),
    sa.Column("read_through", _Instant, nullable=False),
    sa.Column("recorded_at", _Instant, nullable=False),
    sa.Column("run_id", sa.Text, nullable=False),
)
_IMPORTS = sa.Table(
    "imports", _METADATA, sa.Column("finished_at", _Instant, primary_key=True)
)


@dataclass(frozen=True)
class RawTable:
    """One raw table: ``source`` by its configured name, such as
    ``google_sheets.catalog`` for a named connection."""

    source: str
    table: str

    def __str__(self) -> str:
        return f"{self.source}.{self.table}"

    @property
    def key(self) -> dict[str, str]:
        return {**_source_key(self.source), "table_name": self.table}


@dataclass(frozen=True)
class DayRead:
    """A read of one day of a windowed table. ``read_through`` is how far into
    the day it got, never past the day's end. Source coverage may claim
    nothing later than ``covers_through``, and nothing at all when it is
    None."""

    day: date
    read_through: datetime
    covers_through: datetime | None
    run_id: str

    def beats(self, other: "DayRead") -> bool:
        """Whether this read says more about the day than ``other`` does."""
        if self.read_through != other.read_through:
            return self.read_through > other.read_through
        if self.covers_through is None:
            return False
        return (
            other.covers_through is None or self.covers_through > other.covers_through
        )


@dataclass(frozen=True)
class SnapshotRead:
    """A read of a snapshot table, which had everything up to ``read_through``."""

    read_through: datetime
    run_id: str


@dataclass(frozen=True)
class TableRecord:
    """What is recorded of one table."""

    days: Mapping[date, DayRead]
    snapshot: SnapshotRead | None


def day_read(
    window: tuple[datetime, datetime], facts: Mapping[str, object], run_id: str
) -> DayRead:
    """The read of the day that ``window`` bounds, from the facts a load
    reports: ``window_end`` and, when the source sets one, ``coverage_end``.
    A read that doesn't say where it ended counts as just begun."""
    begins, ends = (bound.astimezone(UTC) for bound in window)
    read = facts.get("window_end")
    through = begins if read is None else datetime.fromisoformat(str(read))
    covers: datetime | None = through if read is not None else None
    if "coverage_end" in facts:
        claimed = str(facts["coverage_end"])
        covers = datetime.fromisoformat(claimed) if claimed else None
    return DayRead(
        window[0].date(),
        max(begins, min(ends, through.astimezone(UTC))),
        None if covers is None else min(ends, covers.astimezone(UTC)),
        run_id,
    )


def _source_key(source: str) -> dict[str, str]:
    name, _, connection = source.partition(".")
    return {"source": name, "connection": connection}


def _where(table: sa.Table, key: Mapping[str, str]) -> sa.ColumnElement[bool]:
    return sa.and_(*(table.c[name] == value for name, value in key.items()))


def _lock(connection: Connection, lock: int) -> None:
    """Hold ``lock`` until the transaction ends."""
    if connection.dialect.name == "postgresql":
        _ = connection.execute(
            sa.text("select pg_advisory_xact_lock(:lock)"), {"lock": lock}
        )


def _save_days(
    connection: Connection, table: RawTable, reads: Sequence[DayRead]
) -> None:
    """Add ``reads``, each only where it says more than the day's row does."""
    now = datetime.now(UTC)
    dialect = sqlite if connection.dialect.name == "sqlite" else postgresql
    for at in range(0, len(reads), _BATCH):
        adding = dialect.insert(_DAYS).values(
            [
                {
                    **table.key,
                    "day": read.day,
                    "read_through": read.read_through,
                    "covers_through": read.covers_through,
                    "recorded_at": now,
                    "run_id": read.run_id,
                }
                for read in reads[at : at + _BATCH]
            ]
        )
        new, old = adding.excluded, _DAYS.c
        # The same order as DayRead.beats.
        beats = sa.or_(
            new.read_through > old.read_through,
            sa.and_(
                new.read_through == old.read_through,
                new.covers_through.is_not(None),
                sa.or_(
                    old.covers_through.is_(None),
                    new.covers_through > old.covers_through,
                ),
            ),
        )
        columns = ("read_through", "covers_through", "recorded_at", "run_id")
        _ = connection.execute(
            adding.on_conflict_do_update(
                index_elements=list(_DAYS.primary_key.columns),
                set_={name: new[name] for name in columns},
                where=beats,
            )
        )


def _save_snapshot(
    connection: Connection, table: RawTable, read: SnapshotRead
) -> None:
    dialect = sqlite if connection.dialect.name == "sqlite" else postgresql
    adding = dialect.insert(_SNAPSHOTS).values(
        {
            **table.key,
            "read_through": read.read_through,
            "recorded_at": datetime.now(UTC),
            "run_id": read.run_id,
        }
    )
    new = adding.excluded
    columns = ("read_through", "recorded_at", "run_id")
    _ = connection.execute(
        adding.on_conflict_do_update(
            index_elements=list(_SNAPSHOTS.primary_key.columns),
            set_={name: new[name] for name in columns},
            where=new.read_through > _SNAPSHOTS.c.read_through,
        )
    )


def _days(connection: Connection, table: RawTable) -> dict[date, DayRead]:
    found = connection.execute(
        sa.select(
            _DAYS.c.day, _DAYS.c.read_through, _DAYS.c.covers_through, _DAYS.c.run_id
        ).where(_where(_DAYS, table.key))
    ).all()
    rows = cast(Sequence[tuple[date, datetime, datetime | None, str]], found)
    return {
        day: DayRead(day, through, covers, run_id)
        for day, through, covers, run_id in rows
    }


def _snapshot(connection: Connection, table: RawTable) -> SnapshotRead | None:
    found = connection.execute(
        sa.select(_SNAPSHOTS.c.read_through, _SNAPSHOTS.c.run_id).where(
            _where(_SNAPSHOTS, table.key)
        )
    ).one_or_none()
    if found is None:
        return None
    through, run_id = cast(tuple[datetime, str], cast(object, found))
    return SnapshotRead(through, run_id)


class LoadRecord:
    """The record, in the database of ``engine``."""

    def __init__(self, engine: Engine) -> None:
        self._engine: Engine = engine

    def create(self) -> None:
        """Create the schema and its tables where they are missing."""
        with self._engine.begin() as connection:
            _lock(connection, _SETUP_LOCK)
            if connection.dialect.name == "postgresql":
                _ = connection.execute(CreateSchema(SCHEMA, if_not_exists=True))
            _METADATA.create_all(connection)

    def save_days(
        self,
        table: RawTable,
        reads: Sequence[DayRead],
        resumed_at: datetime | None = None,
    ) -> bool:
        """Record ``reads``, one load's days in order. ``resumed_at`` is where
        the load started reading when that is partway through the first day.
        Nothing vouches for the hours before it unless the record already
        reaches it, so otherwise that day is left as it was: False."""
        with self._engine.begin() as connection:
            whole = resumed_at is None
            if resumed_at is not None and reads:
                held = _days(connection, table).get(reads[0].day)
                whole = held is not None and held.read_through >= resumed_at
            _save_days(connection, table, reads if whole else reads[1:])
        return whole

    def save_snapshot(self, table: RawTable, read: SnapshotRead) -> None:
        with self._engine.begin() as connection:
            _save_snapshot(connection, table, read)

    def read(self, table: RawTable) -> TableRecord:
        with self._engine.begin() as connection:
            return TableRecord(_days(connection, table), _snapshot(connection, table))

    def tables(self) -> set[RawTable]:
        """Every table with a day or a snapshot read recorded."""
        found: set[RawTable] = set()
        with self._engine.begin() as connection:
            for held in (_DAYS, _SNAPSHOTS):
                query = sa.select(
                    held.c.source, held.c.connection, held.c.table_name
                ).distinct()
                rows = cast(
                    Sequence[tuple[str, str, str]], connection.execute(query).all()
                )
                for source, named, table in rows:
                    listed = f"{source}.{named}" if named else source
                    found.add(RawTable(listed, table))
        return found

    @contextmanager
    def clearing(
        self,
        source: str,
        *,
        tables: Iterable[str] | None = None,
        before: date | None = None,
    ) -> Generator[None]:
        """Forget ``source``'s tables, or those named, or only their days
        ``before`` a date. The body clears any other record of the same days,
        and no import runs meanwhile. Delete the rows only after this block:
        by then the days are gone for good, so a crash can't leave a deleted
        day recorded as loaded."""
        with self._engine.begin() as connection:
            _lock(connection, _CLEAR_LOCK)
            for held in (_DAYS, _SNAPSHOTS):
                chosen = _where(held, _source_key(source))
                if tables is not None:
                    chosen = sa.and_(chosen, held.c.table_name.in_(list(tables)))
                if before is not None:
                    if held is _SNAPSHOTS:
                        continue
                    chosen = sa.and_(chosen, held.c.day < before)
                _ = connection.execute(sa.delete(held).where(chosen))
            yield

    def clear(
        self,
        source: str,
        *,
        tables: Iterable[str] | None = None,
        before: date | None = None,
    ) -> None:
        with self.clearing(source, tables=tables, before=before):
            pass

    def take(self, table: RawTable) -> TableRecord:
        """Forget ``table``, and return what was recorded for ``put_back``."""
        with self._engine.begin() as connection:
            _lock(connection, _CLEAR_LOCK)
            held = TableRecord(_days(connection, table), _snapshot(connection, table))
            for each in (_DAYS, _SNAPSHOTS):
                _ = connection.execute(sa.delete(each).where(_where(each, table.key)))
        return held

    def put_back(self, table: RawTable, held: TableRecord) -> None:
        with self._engine.begin() as connection:
            _save_days(connection, table, list(held.days.values()))
            if held.snapshot is not None:
                _save_snapshot(connection, table, held.snapshot)

    def import_table(self, table: RawTable, read: Callable[[], TableRecord]) -> None:
        """Take over what ``read`` finds another record says of ``table``. A
        longer read already recorded stays, and a day the other record lacks
        goes. ``read`` runs while no deletion is clearing days, so an import
        can't bring back a day whose rows are being deleted."""
        with self._engine.begin() as connection:
            _lock(connection, _CLEAR_LOCK)
            found = read()
            gone = sorted(_days(connection, table).keys() - found.days.keys())
            for at in range(0, len(gone), _BATCH):
                _ = connection.execute(
                    sa.delete(_DAYS).where(
                        _where(_DAYS, table.key),
                        _DAYS.c.day.in_(gone[at : at + _BATCH]),
                    )
                )
            _save_days(connection, table, list(found.days.values()))
            if found.snapshot is None:
                _ = connection.execute(
                    sa.delete(_SNAPSHOTS).where(_where(_SNAPSHOTS, table.key))
                )
            else:
                _save_snapshot(connection, table, found.snapshot)

    def finish_import(self) -> None:
        """Note that an import finished and matched what it imported."""
        with self._engine.begin() as connection:
            _ = connection.execute(
                sa.insert(_IMPORTS).values({"finished_at": datetime.now(UTC)})
            )

    def imported_at(self) -> datetime | None:
        """When the last import finished; None when none ever has."""
        with self._engine.begin() as connection:
            return cast(
                datetime | None,
                connection.execute(
                    sa.select(sa.func.max(_IMPORTS.c.finished_at))
                ).scalar_one(),
            )


def postgres(env: Mapping[str, str]) -> Engine:
    """The stack's Postgres. The schema shares the database that holds
    Dagster's tables, so a backup of that database includes it."""
    password = env.get(PASSWORD)
    if not password:
        raise RuntimeError(f"Set {PASSWORD}: the record of loaded days is in Postgres")
    return sa.create_engine(
        sa.URL.create(
            "postgresql+psycopg2",
            username="dagster",
            password=password,
            host="postgres",
            port=5432,
            database="dagster",
        ),
        poolclass=sa.NullPool,
        connect_args={"connect_timeout": 10},
    )


def open_record(env: Mapping[str, str]) -> LoadRecord:
    """The stack's record, with its tables created."""
    record = LoadRecord(postgres(env))
    record.create()
    return record
