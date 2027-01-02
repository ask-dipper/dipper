"""What client.yaml says about one load, by the connectors' own rules.

The file stays the one place that says when a load runs, so a change is still
a commit someone can review and undo.
"""

import os
from datetime import date
from typing import NamedTuple

from analytics_client_config import ClientConfig, ConfigError, Refresh, load
from analytics_ingestion.kit.crons import NIGHTLY_HOUR, audit_schedule_name, cron
from analytics_ingestion.kit.reads import WEEKLY_MAX_RUNTIME, table_slots
from analytics_ingestion.registry import SourceDeclaration, default_registry

DEFAULT_HOURS = 4


class Refused(Exception):
    """A load that can't go ahead, in words for the person who asked."""


class Audit(NamedTuple):
    """The weekly run of what is too slow to read every day."""

    cron: str
    seconds: int


class Load(NamedTuple):
    zone: str
    first: date
    cron: str
    per_run: int
    seconds: int
    audit: Audit | None


def _audit(
    config: ClientConfig, declared: SourceDeclaration, options: object, timed: Refresh
) -> Audit | None:
    """The same audit at the same time as its Dagster schedule, if it has one."""
    reads = declared.reads
    source = declared.loader(config, os.environ, None)
    slots = table_slots(source, reads(options) if callable(reads) else reads)
    if not (slots.weekly or slots.weekly_days):
        return None
    chosen = timed.audits.weekly
    if chosen is not None and chosen.calendar:
        raise Refused("This load's own worker takes no custom calendar for its audit.")
    name = audit_schedule_name(f"{declared.name}_load", "weekly")
    at = chosen.at if chosen else None
    line = cron("weekly", name, NIGHTLY_HOUR, at=at)
    return Audit(line, int(WEEKLY_MAX_RUNTIME.total_seconds()))


def client(source: str) -> Load:
    """The one daily time and the history this worker can run, or Refused."""
    try:
        config = load(os.environ)
    except ConfigError:
        raise Refused("The load worker couldn't read client.yaml.") from None
    options = config.sources.raw(source)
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
    if not isinstance(first, date):
        raise Refused("This load has no first day, which its worker needs.")
    declared = default_registry().declarations[source]
    hours = declared.max_runtime
    return Load(
        config.reporting_time_zone,
        first,
        cron(schedule.refresh, f"{source}_refresh_schedule", at=schedule.at),
        # Roster's publisher takes at most three days at a time.
        3 if source == "roster" else declared.days_per_run,
        int(hours.total_seconds()) if hours else DEFAULT_HOURS * 3600,
        _audit(config, declared, options, schedule),
    )


def describe(job: dict) -> dict:
    found = client(job["source"])
    audit = found.audit._asdict() if found.audit else None
    return {**found._asdict(), "first": str(found.first), "audit": audit}
