"""What client.yaml says about one load, by the connectors' own rules.

The file stays the one place that says when a load runs, so a change is still
a commit someone can review and undo.
"""

import os
from collections.abc import Mapping
from datetime import date
from typing import NamedTuple

from analytics_client_config import (
    ClientConfig,
    ConfigError,
    Refresh,
    load,
    raw_target_name,
)
from analytics_ingestion.kit.crons import NIGHTLY_HOUR, audit_schedule_name, cron
from analytics_ingestion.kit.reads import WEEKLY_MAX_RUNTIME, table_slots
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import SourceDeclaration, default_registry

DEFAULT_HOURS = 4


class Refused(Exception):
    """A load that can't go ahead, in words for the person who asked."""


class Audit(NamedTuple):
    """The weekly run of what is too slow to read every day."""

    cron: str
    seconds: int


class Listed(NamedTuple):
    """A source client.yaml turns on, or one of its connections."""

    declared: SourceDeclaration
    connection: str | None
    options: object


def listed(config: ClientConfig, name: str) -> Listed:
    """What ``name`` is: a load's name without ``_load``, as Dagster and the
    raw tables have it, such as ``klaviyo`` or ``veracore_<connection>``."""
    for source, declared in default_registry().declarations.items():
        options = config.sources.raw(source)
        found: Mapping[str | None, object] = {None: options} if options else {}
        if source in config.sources.registry.connection_sources:
            found = options if isinstance(options, Mapping) else {}
        for connection, each in found.items():
            full = f"{source}.{connection}" if connection else source
            if raw_target_name(full) == name:
                return Listed(declared, connection, each)
    raise Refused("client.yaml turns on no load with this name.")


class Load(NamedTuple):
    zone: str
    # None for a load that reads each of its tables whole.
    first: date | None
    cron: str
    per_run: int
    seconds: int
    audit: Audit | None
    budget: str | None


def _audit(
    found: Listed, name: str, source: WindowedSource, timed: Refresh
) -> Audit | None:
    """The same audit at the same time as its Dagster schedule, if it has one."""
    reads = found.declared.reads
    slots = table_slots(source, reads(found.options) if callable(reads) else reads)
    if not (slots.weekly or slots.weekly_days):
        return None
    chosen = timed.audits.weekly
    if chosen is not None and chosen.calendar:
        raise Refused("This load's own worker takes no custom calendar for its audit.")
    schedule = audit_schedule_name(f"{name}_load", "weekly")
    at = chosen.at if chosen else None
    line = cron("weekly", schedule, NIGHTLY_HOUR, at=at)
    return Audit(line, int(WEEKLY_MAX_RUNTIME.total_seconds()))


def client(source: str) -> Load:
    """The one daily time and the history this worker can run, or Refused."""
    try:
        config = load(os.environ)
    except ConfigError:
        raise Refused("The load worker couldn't read client.yaml.") from None
    found = listed(config, source)
    declared, connection, options = found
    if declared.job_per_table:
        raise Refused(
            "This source has a load per table, which this worker can't run yet."
        )
    schedule = getattr(options, "schedule", None)
    if (
        not isinstance(schedule, Refresh)
        or schedule.refresh != "daily"
        or schedule.calendar
    ):
        raise Refused(
            "This load runs on its own worker, which takes one daily time and no "
            "custom calendar."
        )
    first = getattr(options, "history_start", None)
    tables = declared.loader(config, os.environ, connection)
    if not isinstance(first, date):
        if any(table.windowed for table in tables.tables):
            raise Refused("This load has no first day, which its worker needs.")
        first = None
    hours = declared.max_runtime
    return Load(
        config.reporting_time_zone,
        first,
        cron(schedule.refresh, f"{source}_refresh_schedule", at=schedule.at),
        # Roster's publisher takes at most three days at a time.
        3 if source == "roster" else declared.days_per_run,
        int(hours.total_seconds()) if hours else DEFAULT_HOURS * 3600,
        _audit(found, source, tables, schedule),
        declared.api_budget,
    )


def describe(job: dict) -> dict:
    """Every load asked for at once, since starting Python is the slow part."""
    return {name: _described(name) for name in job["sources"]}


def _described(name: str) -> dict:
    try:
        found = client(name)
    except Refused as error:
        return {"refused": str(error)}
    audit = found.audit._asdict() if found.audit else None
    first = str(found.first) if found.first else None
    return {**found._asdict(), "first": first, "audit": audit}
