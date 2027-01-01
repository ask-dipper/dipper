"""Parsed client.yaml option blocks that several connectors' sources share."""

from dataclasses import dataclass
from datetime import date

from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules


@dataclass(frozen=True)
class Refreshed:
    """A source of snapshot tables: only how often its schedule refreshes."""

    schedule: Refresh | None


@dataclass(frozen=True)
class Windowed:
    """A source read in daily windows from ``history_start``, its first day:
    in the ad account's time zone for Meta Ads, else the reporting time zone."""

    history_start: date
    schedule: Refresh | None


def parse_windowed(source: Reader, rules: Rules) -> Windowed:
    source.only("history_start", "schedule")
    return Windowed(source.day("history_start"), rules.schedule(source))


def parse_refreshed(source: Reader, rules: Rules) -> Refreshed:
    source.only("schedule")
    return Refreshed(rules.schedule(source))
