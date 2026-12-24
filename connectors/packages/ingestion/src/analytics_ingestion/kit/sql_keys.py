"""The job that checks a SQL table's merge key before its first load.

``key_check`` builds it for one SQL source, whose declaration lists it in
``jobs``. A person starts it with a candidate key and a range of days. It is
never part of a load: no load runs it, and it writes nothing.
"""

import re
from collections.abc import Callable, Mapping
from dataclasses import asdict
from datetime import date, datetime, time, timedelta
from typing import TYPE_CHECKING, cast
from zoneinfo import ZoneInfo

from analytics_client_config import ClientConfig, config_path, load

from analytics_ingestion.kit.source_job import Reported, SourceJob

if TYPE_CHECKING:
    from analytics_ingestion.kit.sql import Database

type Open = Callable[[ClientConfig, Mapping[str, str], str], Database]

# As client.yaml requires of each.
TABLE = re.compile(r"[a-z_][a-z0-9_]*")
COLUMN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
ANSWERS = (
    "input_rows",
    "null_key_rows",
    "groups",
    "excess_rows",
    "colliding_groups",
)


def key_check(source: str, bills: str, database: Open) -> SourceJob:
    """The job ``<source>_key_check``. ``bills`` says what its query costs, and
    ``database`` opens one of the source's connections."""

    def run(env: Mapping[str, str], settings: Mapping[str, str]) -> Reported:
        return check(source, database, env, settings)

    return SourceJob(
        name=f"{source}_key_check",
        # Dagster needs each job's step to have a name of its own.
        step=f"check_{source}_key",
        description=(
            "Count how often a candidate primary_key repeats among the rows of one "
            "table in a range of days, before a first load merges on it. Reports only "
            "counts, never a value of a row, and loads and changes nothing. It is an "
            f"extra read and aggregation of every row in the range: {bills} A range "
            "without repeats proves nothing about other days or later corrections, "
            "and a repeat may be an exact copy, so the counts choose no key and no row."
        ),
        settings={
            "connection": (
                f"The connection that reads the table: its name under sources.{source}."
            ),
            "table": (
                "The table, by its name at the source. client.yaml need not list it."
            ),
            "primary_key": (
                "The candidate key's columns, separated by commas, such as "
                "order_id, line_id, shipment_id."
            ),
            "window_column": (
                "The date or timestamp column that picks the range, as for a load."
            ),
            "first_day": (
                "The first day to read, YYYY-MM-DD in the reporting time zone."
            ),
            "last_day": "The last day to read, YYYY-MM-DD, itself included.",
        },
        run=run,
        reports=(
            "connection",
            "table",
            "primary_key",
            "window_column",
            "first_day",
            "last_day",
            *ANSWERS,
        ),
        items={},
        max_seconds=1800,
    )


def check(
    source: str, database: Open, env: Mapping[str, str], settings: Mapping[str, str]
) -> Reported:
    # Loads the SQL libraries only when a check runs.
    from analytics_ingestion.kit.sql_key_counts import Candidate, count_keys

    asked = {name: value.strip() for name, value in settings.items()}
    key = _columns(asked["primary_key"])
    table = _named("table", asked["table"], TABLE)
    window_column = _named("window_column", asked["window_column"], COLUMN)
    first, last = (_day(name, asked[name]) for name in ("first_day", "last_day"))
    if last < first:
        raise ValueError(f"last_day {last} is before first_day {first}")

    config = load(env)
    connection = asked["connection"]
    if (source, connection) not in config.sources.connections:
        raise ValueError(
            f"{config_path(env)}: sources.{source} lists no connection {connection!r}"
        )
    zone = ZoneInfo(config.reporting_time_zone)
    window = (
        datetime.combine(first, time(), zone),
        datetime.combine(last + timedelta(days=1), time(), zone),
    )
    counts = count_keys(
        database(config, env, connection),
        Candidate(table, key, window_column, window, config.reporting_time_zone),
    )
    found = cast(Mapping[str, int], asdict(counts))
    return {
        "connection": connection,
        "table": table,
        "primary_key": ", ".join(key),
        "window_column": window_column,
        "first_day": first.isoformat(),
        "last_day": last.isoformat(),
        **{name: str(count) for name, count in found.items()},
    }


def _named(setting: str, value: str, pattern: re.Pattern[str]) -> str:
    if not pattern.fullmatch(value):
        raise ValueError(f"{setting}: {value!r} is not a name that client.yaml takes")
    return value


def _columns(value: str) -> tuple[str, ...]:
    columns = tuple(
        _named("primary_key", part.strip(), COLUMN) for part in value.split(",")
    )
    if len(set(columns)) < len(columns):
        raise ValueError("primary_key names a column twice")
    return columns


def _day(setting: str, value: str) -> date:
    try:
        # fromisoformat also takes days written without dashes or by week.
        day = date.fromisoformat(value)
    except ValueError:
        day = None
    if day is None or day.isoformat() != value:
        raise ValueError(f"{setting}: {value!r} is not a YYYY-MM-DD day")
    return day
