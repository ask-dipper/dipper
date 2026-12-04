"""Shared values for Acme's synthetic staging rows."""

from datetime import UTC, date, datetime, time, timedelta
from functools import cache
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from zoneinfo import ZoneInfo

SHOP_ID = "gid://shopify/Shop/1001"

type JsonScalar = str | int | bool | None
type JsonObject = dict[str, JsonScalar]
type StagedRow = tuple[str, JsonObject]


def gid(kind: str, number: int) -> str:
    """Make a synthetic Shopify ID, matching the format in staging."""
    return f"gid://shopify/{kind}/{number}"


def timestamp(moment: datetime) -> str:
    """Write a UTC instant for a staging timestamp without time zone."""
    return moment.astimezone(UTC).replace(tzinfo=None).isoformat()


def start_of(day: date, zone: ZoneInfo) -> datetime:
    """Get the start of a local day as a UTC instant."""
    return datetime.combine(day, time(), zone).astimezone(UTC)


@cache
def _bounds_for_day(day: date, zone: ZoneInfo) -> tuple[datetime, datetime, str, str]:
    started = start_of(day, zone)
    ended = start_of(day + timedelta(days=1), zone)
    return started, ended, timestamp(started), timestamp(ended)


def day_bounds(day: date, zone: ZoneInfo, now: datetime) -> JsonObject:
    """Return Pipelines Shopify report window metadata for ``day`` as of ``now``."""
    _started, ended, started_str, ended_str = _bounds_for_day(day, zone)
    return {
        "shop_time_zone": zone.key,
        "day_started_at": started_str,
        "day_ended_at": ended_str,
        "is_day_closed": now >= ended,
    }
