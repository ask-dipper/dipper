"""The load record (ADR 0124) against a stack's own Postgres and Dagster
instance, run in its ingestion container by scripts/platform.d/load-record.sh:

    python - load    load made-up history: stopped halfway, resumed, with a
                     gap filled and today read in part; two sources at once;
                     then import twice and catch a planted difference
    python - drop    forget every made-up day and read, and leave no rows

Each step runs in a process of its own, so a step can be killed like a run.
The sources read nothing from outside and load DuckDB files in ``ROOT``.
"""

import os
import sys
import traceback
from collections.abc import Callable, Iterator, Mapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import dlt
from analytics_client_config import load
from dlt.extract.source import DltSource

from analytics_ingestion.defs.load_history import (
    compare,
    dagster_history,
    import_history,
)
from analytics_ingestion.defs.source_drop import wipe
from analytics_ingestion.kit import partitioned
from analytics_ingestion.kit.load_record import (
    DayRead,
    LoadRecord,
    RawTable,
    open_record,
)
from analytics_ingestion.kit.partitioned import Plan, capture_by_day
from analytics_ingestion.kit.partitioned_schedules import RANGE_END, RANGE_START
from analytics_ingestion.kit.plan import windowed_keys
from analytics_ingestion.kit.recovery import TickDays
from analytics_ingestion.kit.record_loads import Loaded
from analytics_ingestion.kit.sql_client import sql_client
from analytics_ingestion.kit.windowed import Table, WindowedSource, pipeline
from analytics_ingestion.source_data import pipe_owned

ROOT = Path("/tmp/load-record-drill")
SOURCES = ("drill_one", "drill_two")
KILLED = 9
TABLES = (
    Table("events", ("day",), "day", "Made-up events, one a day."),
    Table("lists", ("id",), None, "A made-up list."),
)
ZONE = ZoneInfo(load(os.environ).reporting_time_zone)
TODAY = datetime.now(ZONE).date()
FIRST = TODAY - timedelta(days=24)


def day(number: int) -> str:
    return (FIRST + timedelta(days=number)).isoformat()


def rows_between(
    _env: Mapping[str, str], start: datetime, end: datetime
) -> DltSource:
    first = start.astimezone(ZONE).date()
    last = (end - timedelta(microseconds=1)).astimezone(ZONE).date()
    days = [
        {"day": (first + timedelta(days=n)).isoformat()}
        for n in range((last - first).days + 1)
    ]

    @dlt.source(name="drill")
    def drill() -> Iterator[object]:
        yield dlt.resource(
            days, name="events", primary_key="day", write_disposition="merge"
        )
        yield dlt.resource([{"id": 1}], name="lists", write_disposition="replace")

    return drill()


def source(name: str) -> WindowedSource:
    return WindowedSource(name, TABLES, rows_between)


def plan(name: str) -> Plan:
    return Plan(FIRST, f"{name}_load", None)


def run(name: str, first: int, last: int) -> None:
    job = capture_by_day(ZONE.key, source(name), plan(name)).resolve_job_def(
        f"{name}_load"
    )
    with dg.DagsterInstance.get() as instance:
        result = job.execute_in_process(
            instance=instance, tags={RANGE_START: day(first), RANGE_END: day(last)}
        )
    assert result.success


def killed_before_recording(name: str, first: int, last: int) -> None:
    """Die once the rows are written, before anything records them."""

    def die(_: Loaded, _daily: object, _span: object) -> None:
        os._exit(KILLED)

    partitioned.record_days = die
    run(name, first, last)


def step(work: Callable[[], None], exits: int = 0) -> None:
    finish(start(work), exits)


def start(work: Callable[[], None]) -> int:
    child = os.fork()
    if child:
        return child
    code = 1
    try:
        work()
        code = 0
    finally:
        # The parent reads only the exit code, so say what went wrong here.
        if code:
            traceback.print_exc()
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(code)


def finish(child: int, exits: int = 0) -> None:
    _, status = os.waitpid(child, 0)
    found = os.waitstatus_to_exitcode(status)
    assert found == exits, f"a step exited with {found}, not {exits}"


def recorded(name: str) -> Mapping[date, DayRead]:
    return open_record(os.environ).read(RawTable(name, "events")).days


def numbers(name: str) -> list[int]:
    return sorted((found - FIRST).days for found in recorded(name))


def check_history() -> None:
    assert numbers("drill_one") == list(range(25)), numbers("drill_one")
    days = recorded("drill_one")
    now = datetime.now(UTC)
    assert days[TODAY].read_through <= now, "today is read only in part"
    ends = datetime.combine(TODAY, datetime.min.time(), ZONE).astimezone(UTC)
    assert days[TODAY - timedelta(days=1)].read_through == ends
    opened = pipeline("drill_one", os.environ)
    with sql_client(opened.destination, "raw_drill_one") as client:
        [[rows, distinct]] = client.execute_sql(
            "select count(*), count(distinct day) from events"
        ) or [[None, None]]
    assert (rows, distinct) == (25, 25), "a day read again leaves no second row"


def check_gap() -> None:
    """The next refresh goes back to the one day nothing read."""
    daily = dg.DailyPartitionsDefinition(
        start_date=FIRST.isoformat(), timezone=ZONE.key, end_offset=1
    )
    days = TickDays(daily, daily.get_partition_keys(), plan("drill_one"))
    keys = windowed_keys(source("drill_one")).values()
    with dg.DagsterInstance.get() as instance:
        ranges = days.refresh_ranges(instance, keys, narrow=True)
    assert ranges[0][0] == day(20), ranges


def differences(*, importing: bool = False) -> list[str]:
    record = open_record(os.environ)
    with dg.DagsterInstance.get() as instance:
        history = dagster_history(instance, os.environ)
        found = (import_history if importing else compare)(history, record)
    return [str(each) for each in found]


def check_same() -> None:
    assert differences() == []


def check_planted() -> None:
    open_record(os.environ).clear(
        "drill_one", tables=["events"], before=FIRST + timedelta(days=2)
    )
    found = differences()
    assert len(found) == 2, found
    assert all(f"events {day(n)}" in each for n, each in enumerate(found)), found


def check_import() -> None:
    assert differences(importing=True) == []
    assert differences(importing=True) == []
    assert open_record(os.environ).imported_at() is not None


def race(record: LoadRecord, ends: list[datetime]) -> None:
    table = RawTable("drill_race", "events")
    for end in ends:
        _ = record.save_days(table, [DayRead(FIRST, end, end, "race")])


def check_race() -> None:
    """Two writers of one day, one further on than the other, in any order."""
    noon = datetime.combine(FIRST, datetime.min.time(), ZONE) + timedelta(hours=12)
    early = [noon - timedelta(seconds=n) for n in range(1, 101)]
    late = [noon - timedelta(hours=1), *([noon] * 100)]
    children = [
        start(lambda ends=ends: race(open_record(os.environ), ends))
        for ends in (early, late)
    ]
    for child in children:
        finish(child)
    assert recorded("drill_race")[FIRST].read_through == noon
    open_record(os.environ).clear("drill_race")


def history() -> None:
    step(lambda: run("drill_one", 0, 6))
    step(lambda: killed_before_recording("drill_one", 7, 13), exits=KILLED)
    assert numbers("drill_one") == list(range(7)), "a killed load records no day"
    step(lambda: run("drill_one", 7, 13))
    step(lambda: run("drill_one", 14, 19))
    step(lambda: run("drill_one", 21, 24))
    step(check_gap)
    step(lambda: run("drill_one", 20, 20))
    step(check_history)
    step(check_same)
    # Two sources load at once, each in a process of its own.
    children = [
        start(lambda name=name: run(name, 18, 24)) for name in reversed(SOURCES)
    ]
    for child in children:
        finish(child)
    assert numbers("drill_two") == list(range(18, 25))
    step(check_race)
    step(check_same)
    step(check_planted)
    step(check_import)


def forget(name: str) -> None:
    with (
        dg.DagsterInstance.get() as instance,
        open_record(os.environ).clearing(name),
    ):
        assert wipe(instance, pipe_owned(name))


def drop() -> None:
    for name in SOURCES:
        step(lambda name=name: forget(name))
        assert numbers(name) == []
    step(check_same)


def main(arguments: list[str]) -> int:
    ROOT.mkdir(mode=0o700, exist_ok=True)
    os.environ.update(
        ANALYTICS_ENVIRONMENT="local",
        ANALYTICS_INGESTION_STATE_ROOT=str(ROOT),
    )
    match arguments:
        case ["load"]:
            history()
        case ["drop"]:
            drop()
        case _:
            sys.stderr.write(__doc__ or "")
            return 2
    sys.stdout.write(f"The load record's {arguments[0]} drill passed.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
