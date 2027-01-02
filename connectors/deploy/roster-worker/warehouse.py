"""The warehouse boundary for Roster. No relation names come from the caller."""

from __future__ import annotations

import os
import re
import secrets
import string
import tempfile
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import NamedTuple
from zoneinfo import ZoneInfo

import snowflake.connector as sf
from analytics_ingestion.kit import windowed
from analytics_ingestion.kit.load_record import (
    DayRead,
    LoadRecord,
    RawTable,
    open_record,
)
from analytics_ingestion.kit.refresh_publication import Cursor, Publication
from analytics_ingestion.kit.staged_refresh import Attempt, StagedRefresh
from analytics_ingestion.kit.warehouses.snowflake import from_env
from analytics_ingestion.roster.source import ROSTER

CONTROL = "pipelines_roster_dbos"
RAW = "raw_roster"
KEYS = {t.name: t.primary_key[0] for t in ROSTER.tables}
WINDOWED = [t.name for t in ROSTER.tables if t.windowed]


class Window(NamedTuple):
    """What one run reads. A history run reads only the windowed tables."""

    start: datetime
    end: datetime
    history: bool


class Staged(NamedTuple):
    """A finished private copy and the rows each of its tables holds."""

    name: str
    counts: dict[str, int]


@contextmanager
def session() -> Iterator[object]:
    v = from_env(os.environ)
    if (
        v.database.upper() != os.environ["ROSTER_DATABASE"]
        or v.role.upper() != os.environ["ROSTER_ROLE"]
    ):
        raise RuntimeError("Incorrect target")
    c = sf.connect(
        account=v.account,
        user=v.user,
        role=v.role,
        warehouse=v.warehouse,
        database=v.database,
        private_key_file=str(v.private_key_path),
        login_timeout=20,
        network_timeout=120,
        session_parameters={
            "QUERY_TAG": "roster-dbos",
            "STATEMENT_TIMEOUT_IN_SECONDS": 180,
        },
    )
    try:
        q = c.cursor()
        q.execute("use secondary roles none")
        if q.execute(
            "select current_database(),current_role(),current_warehouse()"
        ).fetchone() != (v.database.upper(), v.role.upper(), v.warehouse.upper()):
            raise RuntimeError("Unexpected session")
        yield q
    finally:
        c.close()


def gate(q: Cursor) -> Publication:
    return Publication(q, CONTROL, RAW)


def install() -> None:
    with session() as q:
        q.execute(f"create schema {CONTROL} comment='Roster DBOS publication receipts'")
        gate(q).install()


def record() -> LoadRecord:
    r = open_record(os.environ)
    if r.imported_at() is None:
        raise RuntimeError("History not imported")
    return r


def days() -> list[Mapping[date, DayRead]]:
    r = record()
    return [r.read(RawTable("roster", name)).days for name in WINDOWED]


def first_incomplete(first: date, today: date, zone: ZoneInfo) -> date:
    held = days()
    day = first
    while day < today:
        next_day = datetime.combine(day + timedelta(days=1), datetime.min.time(), zone)
        if any(
            day not in d
            or d[day].covers_through is None
            or d[day].covers_through < next_day
            for d in held
        ):
            return day
        day += timedelta(days=1)
    return today


def fresh_name() -> str:
    return "rosterbatch" + "".join(
        secrets.choice(string.ascii_lowercase) for _ in range(20)
    )


def schemas(name: str) -> tuple[str, str]:
    if not re.fullmatch("rosterbatch[a-z]{20}", name):
        raise ValueError("Invalid stage")
    return "raw_" + name, "raw_" + name + "_staging"


def cleanup(name: str) -> None:
    with session() as q:
        for schema in reversed(schemas(name)):
            meta = q.execute(
                f"select schema_owner,comment from "
                f"information_schema.schemata where schema_name='{schema.upper()}'"
            ).fetchall()
            if meta == []:
                continue
            if meta != [(os.environ["ROSTER_ROLE"], name)]:
                raise RuntimeError("Not our schema")
            q.execute(f"drop schema {schema} cascade")


def extract(name: str, window: Window) -> dict[str, int]:
    raw, staging = schemas(name)
    chosen = WINDOWED if window.history else list(KEYS)
    with session() as q:
        for schema in [raw, staging]:
            q.execute(
                f"create transient schema {schema} "
                f"data_retention_time_in_days=0 comment='{name}'"
            )
    with tempfile.TemporaryDirectory() as folder:
        env = {**os.environ, "ANALYTICS_INGESTION_STATE_ROOT": folder}
        reader = replace(ROSTER, name=name)
        pipe = windowed.pipeline(name, env)
        if (
            pipe.dataset_name.lower() != raw
            or pipe.destination.destination_name != "snowflake"
        ):
            raise RuntimeError("Wrong dataset")
        facts = windowed.load(reader, env, (window.start, window.end), chosen)
    with session() as q:
        names = {
            row[0].lower()
            for row in q.execute(
                f"select table_name from information_schema.tables where "
                f"table_schema='{raw.upper()}'"
            ).fetchall()
        }
        counts = {}
        for table in chosen:
            n = facts[table + "_rows"]
            if table not in names:
                if n != 0 or table not in WINDOWED:
                    raise RuntimeError("Incomplete stage")
                q.execute(f"create transient table {raw}.{table} like {RAW}.{table}")
            rows, keys = q.execute(
                f"select count(*),count(distinct {KEYS[table]}) from {raw}.{table}"
            ).fetchone()
            # Inclusive pagination can duplicate keys before dlt merges them.
            if (
                rows != keys
                or rows > n
                or (rows == 0) != (n == 0)
                or (table == "contacts" and (not rows or rows != n))
            ):
                raise RuntimeError("Stage counts disagree")
            counts[table] = rows
        return counts


def publish(token: str, window: Window, staged: Staged) -> str:
    tables = tuple(t for t in ROSTER.tables if t.windowed or not window.history)
    attempt = Attempt(token, schemas(staged.name)[0], window.start, window.end)
    batch = StagedRefresh.complete(
        replace(ROSTER, tables=tables), attempt, staged.counts
    )
    with session() as q:
        return batch.publish(gate(q), record())


def advance(first: date, end: datetime, zone: ZoneInfo) -> None:
    # A fresh snapshot must accompany every new high-water mark.
    local = end.astimezone(zone)
    if first_incomplete(first, local.date(), zone) < local.date():
        raise RuntimeError("Gap in load record")
    r = record()
    contact = r.read(RawTable("roster", "contacts")).snapshot
    if not contact or contact.read_through < end:
        raise RuntimeError("Snapshot not current")
    for d in days():
        if (
            local.date() not in d
            or not d[local.date()].covers_through
            or d[local.date()].covers_through < end
        ):
            raise RuntimeError("Incomplete current day")
    with session() as q:
        at = end.astimezone(UTC).isoformat()
        q.execute(
            "insert into pipelines.coverage_records(source,complete_until,recorded_at) "
            "select 'roster',to_timestamp_tz(%s),current_timestamp() where not exists "
            "(select 1 from pipelines.coverage_records where "
            "source='roster' and complete_until>=to_timestamp_tz(%s))",
            (at, at),
        )
