"""A single durable admission point for the daily tick and Dipper commands."""

from __future__ import annotations

import os
import threading
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import build
import psycopg
import sqlalchemy as sa
import warehouse as wh
import yaml
from dbos import DBOS, DBOSClient

VERSION = os.environ["ROSTER_VERSION"]
ZONE = ZoneInfo(os.environ["ROSTER_TIMEZONE"])
FIRST = date.fromisoformat(os.environ["ROSTER_FIRST"])
HOUR, MINUTE = map(int, os.environ["ROSTER_AT"].split(":"))
APP = "roster-loads"
QUEUE = "roster-serial"
LOCK = threading.RLock()
PG = {
    "user": "dagster",
    "dbname": "dagster",
    "host": "postgres",
    "password": os.environ["DAGSTER_POSTGRES_PASSWORD"],
    "connect_timeout": 8,
}
URL = sa.URL.create(
    "postgresql+psycopg",
    username="dagster",
    password=PG["password"],
    host="postgres",
    database="dagster",
)
ENGINE = sa.create_engine(URL, pool_pre_ping=True)
PREFIX = "roster-"


def db() -> psycopg.Connection:
    return psycopg.connect(**PG)


def setup() -> None:
    with db() as c:
        c.execute("""create schema if not exists roster_worker;
        create table if not exists roster_worker.settings (
          id int primary key check(id=1), enabled boolean not null, due timestamptz);
        insert into roster_worker.settings values(1,false,null) on conflict do nothing;
        create table if not exists roster_worker.runs(
          token text primary key, origin text not null, enqueued timestamptz
          default now(),
          actor text, batch text, first_day date,last_day date,
          started timestamptz, finished timestamptz,
          state text default 'queued', reserved boolean default false, build_id text,
          committed boolean default false);
        create table if not exists roster_worker.logs(
          seq bigserial primary key,token text, at timestamptz default now(),
          message text);
        create table if not exists roster_worker.stages(
          name text primary key, token text, created timestamptz default now());""")
        c.execute(
            "alter table roster_worker.runs add column if not exists version text"
        )
        if c.execute(
            "select 1 from roster_worker.runs where finished is null "
            "and version is distinct from %s limit 1",
            (VERSION,),
        ).fetchone():
            raise RuntimeError("Drain the previous version before starting")


def note(token: str, message: str) -> None:
    with db() as c:
        c.execute(
            "insert into roster_worker.logs(token,message) values(%s,%s)",
            (token, message),
        )


def validate() -> None:
    with open("/etc/analytics/client.yaml") as f:
        config = yaml.safe_load(f)
    source = config["sources"]["roster"]
    schedule = build.check_idle()
    if (
        str(source["history_start"]) != str(FIRST)
        or str(ZONE) != config["reporting_time_zone"]
        or source["schedule"]["refresh"] != "daily"
        or schedule["executionTimezone"] != str(ZONE)
        or schedule["cronSchedule"] != f"{MINUTE} {HOUR} * * *"
    ):
        raise RuntimeError("Configuration changed; replan before loading")
    if os.access("/legacy/development", os.W_OK) or not os.path.isdir(
        "/legacy/development"
    ):
        raise RuntimeError("Legacy lock missing")
    if os.stat("/legacy/development").st_mode & 0o777:
        raise RuntimeError("Legacy writer not fenced")


def plan(
    now: datetime, first: date | None = None, last: date | None = None
) -> tuple[datetime, datetime]:
    today = now.astimezone(ZONE).date()
    if first is None:
        incomplete = wh.first_incomplete(FIRST, today, ZONE)
        first = max(FIRST, min(today - timedelta(days=1), incomplete))
        last = today
    if not FIRST <= first <= last <= today or (last - first).days > 3:
        raise ValueError("Repair older missing days before refreshing")
    start = datetime.combine(first, datetime.min.time(), ZONE)
    end = min(
        now, datetime.combine(last + timedelta(days=1), datetime.min.time(), ZONE)
    )
    return start, end.astimezone(UTC)


def safe[T](token: str, phase: str, fn: Callable[..., T], *args: object) -> T:
    try:
        return fn(*args)
    except Exception as error:  # noqa: BLE001 - never log client exception bodies
        # Don't checkpoint exception bodies from source or warehouse clients.
        note(token, f"{phase} failed ({type(error).__name__})")
    raise RuntimeError(f"{phase} failed")


def begin(token: str) -> tuple[datetime, datetime] | None:
    validate()
    with db() as c:
        row = c.execute(
            "update roster_worker.runs set "
            "started=coalesce(started,now()),state='running' "
            "where token=%s and finished is null returning first_day,last_day",
            (token,),
        ).fetchone()
    if not row:
        return None
    with wh.session() as q:
        if wh.gate(q).claim(token) != "claimed":
            return None
    start, end = plan(datetime.now(UTC).replace(microsecond=0), *row)
    note(token, f"Reading {start.isoformat()} to {end.isoformat()}")
    return start, end


@DBOS.step()
def claim(token: str) -> tuple[datetime, datetime] | None:
    return safe(token, "Planning", begin, token)


def read(
    token: str, start: datetime, end: datetime, history: bool
) -> tuple[str, dict[str, int]]:
    name = wh.fresh_name()
    with db() as c:
        c.execute(
            "insert into roster_worker.stages(name,token) values(%s,%s)", (name, token)
        )
    counts = wh.extract(name, start, end, history)
    note(token, "Staged " + ", ".join(f"{k}: {v}" for k, v in counts.items()))
    return name, counts


@DBOS.step()
def extract(
    token: str, start: datetime, end: datetime, history: bool
) -> tuple[str, dict[str, int]]:
    return safe(token, "Extraction", read, token, start, end, history)


def commit(
    token: str,
    name: str,
    start: datetime,
    end: datetime,
    counts: dict[str, int],
    history: bool,
) -> str:
    validate()
    result = wh.publish(token, name, start, end, counts, history)
    if result == "published":
        with db() as c:
            c.execute(
                "update roster_worker.runs set committed=true where token=%s", (token,)
            )
        note(token, "Raw tables committed and load record saved")
        if not history:
            wh.advance(FIRST, end, ZONE)
    return result


@DBOS.step()
def publish(
    token: str,
    name: str,
    start: datetime,
    end: datetime,
    counts: dict[str, int],
    history: bool,
) -> str:
    return safe(token, "Publication", commit, token, name, start, end, counts, history)


def remove(name: str) -> None:
    wh.cleanup(name)
    with db() as c:
        c.execute("delete from roster_worker.stages where name=%s", (name,))


@DBOS.step()
def cleanup(token: str, name: str) -> None:
    try:
        remove(name)
    except Exception:  # noqa: BLE001 - never log client exception bodies
        note(token, "Private staging cleanup deferred")


@DBOS.step()
def downstream(token: str) -> str:
    def reserve() -> bool:
        with db() as c:
            return (
                c.execute(
                    "update roster_worker.runs set reserved=true where "
                    "token=%s and not reserved returning token",
                    (token,),
                ).fetchone()
                is not None
            )

    def report(key: str) -> None:
        with db() as c:
            c.execute(
                "update roster_worker.runs set build_id=%s where token=%s", (key, token)
            )
        note(token, "Running dbt_build " + key)

    return safe(token, "dbt_build", build.run, token, reserve, report)


@DBOS.workflow(name="roster-refresh")
def refresh(token: str, history: bool, build_after: bool) -> str:
    window = claim(token)
    if window is None:
        return "canceled"
    start, end = window
    name, counts = extract(token, start, end, history)
    result = publish(token, name, start, end, counts, history)
    cleanup(token, name)
    if result != "published":
        return "canceled"
    if build_after:
        downstream(token)
    return "succeeded"


def enqueue(
    c: sa.Connection,
    origin: str,
    actor: str | None = None,
    batch: str | None = None,
    first: date | None = None,
    last: date | None = None,
    build_after: bool = True,
) -> str:
    token = uuid4().hex
    c.execute(
        sa.text(
            "insert into roster_worker.runs(token,origin,actor,batch,"
            "first_day,last_day,version) "
            "values(:token,:origin,:actor,:batch,:first,:last,:version)"
        ),
        {
            "token": token,
            "origin": origin,
            "actor": actor,
            "batch": batch,
            "first": first,
            "last": last,
            "version": VERSION,
        },
    )
    client.enqueue_in_transaction(
        c,
        {
            "workflow_id": PREFIX + token,
            "queue_name": QUEUE,
            "workflow_name": "roster-refresh",
            "app_version": VERSION,
            "priority": 50 if batch else 1,
        },
        token,
        bool(batch),
        build_after,
    )
    return token


def due(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, HOUR, MINUTE, tzinfo=ZONE)


def switch(on: bool) -> None:
    now = datetime.now(ZONE)
    at = due(now.date())
    if at <= now:
        at = due(now.date() + timedelta(days=1))
    with db() as c:
        c.execute(
            "update roster_worker.settings set enabled=%s,due=%s where enabled<>%s",
            (on, at if on else None, on),
        )


def tick() -> None:
    # The cursor and admission commit together. Collapse missed ticks; the
    # load record tells the next refresh which days still need reading.
    with ENGINE.begin() as c:
        now = datetime.now(ZONE)
        row = c.execute(
            sa.text(
                "select due from roster_worker.settings where enabled and "
                "due<=now() for update"
            )
        ).first()
        if row:
            enqueue(c, "schedule")
            at = due(now.date())
            if at <= now:
                at = due(now.date() + timedelta(days=1))
            c.execute(sa.text("update roster_worker.settings set due=:at"), {"at": at})


def settle() -> None:
    with db() as c:
        pending = c.execute(
            "select token from roster_worker.runs where finished is null"
        ).fetchall()
        for (token,) in pending:
            [w] = client.list_workflows(workflow_ids=[PREFIX + token], load_input=False)
            if w.app_version != VERSION:
                raise RuntimeError("Drain previous version first")
            if w.status in ("ENQUEUED", "PENDING", "DELAYED", "SUSPENDED"):
                continue
            state = (
                w.output
                if w.status == "SUCCESS"
                else ("canceled" if w.status == "CANCELLED" else "failed")
            )
            c.execute(
                "update roster_worker.runs set finished=now(),state=%s where token=%s",
                (state, token),
            )
            c.execute(
                "insert into roster_worker.logs(token,message) values(%s,%s)",
                (token, state),
            )


def cancel(token: str) -> bool:
    with db() as c:
        row = c.execute(
            "select committed,finished from roster_worker.runs where token=%s", (token,)
        ).fetchone()
    if not row or row[1] or row[0]:
        return False
    with wh.session() as q:
        if wh.gate(q).revoke(token) != "revoked":
            return False
    client.cancel_workflow(PREFIX + token)
    settle()
    return True


def boot() -> None:
    global client
    setup()
    DBOS(
        config={
            "name": APP,
            "application_version": VERSION,
            "executor_id": "roster-" + VERSION,
            "system_database_url": URL.render_as_string(hide_password=False),
            "enable_otlp": False,
            "log_level": "CRITICAL",
        }
    )
    DBOS.launch()
    DBOS.register_queue(QUEUE, global_concurrency=1, polling_interval_sec=0.5)
    client = DBOSClient(
        system_database_url=URL.render_as_string(hide_password=False),
        application_name=APP,
    )
    settle()
