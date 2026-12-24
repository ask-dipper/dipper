"""Shared values for Acme's synthetic staging rows."""

from datetime import UTC, date, datetime, time, timedelta
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

if TYPE_CHECKING:
    from collections.abc import Iterator

SHOP_ID = "gid://shopify/Shop/1001"
ZONE = ZoneInfo("America/New_York")

type JsonScalar = str | int | bool | None
type JsonObject = dict[str, JsonScalar]
type StagedRow = tuple[str, JsonObject]


def gid(kind: str, number: int) -> str:
    """Make a synthetic Shopify ID, matching the format in staging."""
    return f"gid://shopify/{kind}/{number}"


def timestamp(moment: datetime) -> str:
    """Write a UTC instant for a staging timestamp without time zone."""
    return moment.astimezone(UTC).replace(tzinfo=None).isoformat()


def days(first: date, last: date) -> Iterator[date]:
    """Every day from ``first`` through ``last``."""
    for n in range((last - first).days + 1):
        yield first + timedelta(days=n)


def start_of(day: date) -> datetime:
    """Get the start of a day at Acme as a UTC instant."""
    return datetime.combine(day, time(), ZONE).astimezone(UTC)


def day_bounds(day: date, now: datetime) -> JsonObject:
    """Return Dipper Connectors Shopify report window metadata for ``day`` as of ``now``."""
    ended = start_of(day + timedelta(days=1))
    return {
        "shop_time_zone": ZONE.key,
        "day_started_at": timestamp(start_of(day)),
        "day_ended_at": timestamp(ended),
        "is_day_closed": now >= ended,
    }
