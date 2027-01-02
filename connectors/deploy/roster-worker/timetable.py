"""The daily refresh's time, read from client.yaml by the connectors' own rules.

The file stays the one place that says when a load runs, so a change is still
a commit someone can review and undo.
"""

from collections.abc import Mapping
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from analytics_client_config import ConfigError, load
from analytics_client_config.sources.roster import SOURCE
from analytics_ingestion.kit.crons import cron

SCHEDULE = "roster_refresh_schedule"


class Unsupported(ValueError):
    """client.yaml asks for something this worker can't run."""


def wanted(env: Mapping[str, str], first: date, zone: ZoneInfo) -> str:
    """The cron line client.yaml asks for: always one time each day."""
    try:
        config = load(env)
    except ConfigError:
        raise Unsupported("The load worker couldn't read client.yaml.") from None
    roster = config.sources.get(SOURCE)
    schedule = roster and roster.schedule
    if not schedule or schedule.refresh != "daily" or schedule.calendar:
        raise Unsupported(
            "This load runs on its own worker, which takes one daily time and no "
            "custom calendar."
        )
    if roster.history_start != first or config.reporting_time_zone != str(zone):
        raise Unsupported(
            "This load runs on its own worker, which must be replaced to change "
            "its first day or time zone."
        )
    return cron(schedule.refresh, SCHEDULE, at=schedule.at)


def after(line: str, now: datetime) -> datetime:
    """The first start after ``now``, in its time zone."""
    minute, hour, *_ = line.split()
    at = now.replace(hour=int(hour), minute=int(minute), second=0, microsecond=0)
    return at if at > now else at + timedelta(days=1)
