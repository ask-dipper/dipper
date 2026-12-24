"""Hourly Shopify web sessions tied 1:1 to Acme's web orders."""

from collections import Counter
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING

from acme_seed.dice import Dice
from acme_seed.plans import HOURS, OUTAGE_DAY, cyber_weekend, day_plans
from acme_seed.rows import SHOP_ID, ZONE, JsonObject, day_bounds, start_of, timestamp

if TYPE_CHECKING:
    from collections.abc import Sequence

CONVERSION = 0.024
CYBER_CONVERSION = 0.036
OUTAGE_CONVERSION = 0.009
CARTS, CHECKOUTS = 0.06, 0.016
BOTS = 0.1
BOTS_LABELED_FROM = date(2025, 10, 7)
HOUR = timedelta(hours=1)
DEVICES = ((("mobile",), 0.68, 0.8), (("desktop",), 0.28, 1.5), (("tablet",), 0.04, 1.0))
COUNTRIES = ((("US",), 0.88, 1.0), (("CA",), 0.08, 0.9), (("GB",), 0.04, 0.6))
SOURCES = (
    (("direct", "Direct"), 0.27, 1.3),
    (("organic", "Google"), 0.22, 1.0),
    (("organic", "Instagram"), 0.11, 0.5),
    (("paid", "Google Ads"), 0.16, 1.1),
    (("paid", "Meta Ads"), 0.12, 0.7),
    (("paid", "TikTok Ads"), 0.07, 0.65),
    (("unknown", None), 0.05, 0.8),
)


@dataclass(frozen=True)
class Group:
    """A device type, country, traffic type, and marketing channel."""

    names: tuple[str | None, ...]
    share: float
    conversion: float


GROUPS = tuple(
    Group(
        device[0] + country[0] + source[0],
        device[1] * country[1] * source[1],
        device[2] * country[2] * source[2],
    )
    for device in DEVICES
    for country in COUNTRIES
    for source in SOURCES
)
BOT_GROUP = ("desktop", None, "unknown", None)
COLUMNS = ("device_type", "country_code", "traffic_type", "marketing_channel")


def _conversion_rate(day: date) -> float:
    if cyber_weekend(day):
        return CYBER_CONVERSION
    if day == OUTAGE_DAY:
        return OUTAGE_CONVERSION
    return CONVERSION


def acme_sessions(
    day: date,
    now: datetime,
    *,
    web_orders: Counter[datetime] | None = None,
) -> list[JsonObject]:
    """The report's rows for ``day``, as Shopify would show them at ``now``."""
    if web_orders is None:
        web_orders = Counter(
            plan.created.replace(minute=0, second=0)
            for plan in day_plans(day)
            if plan.channel == "web" and plan.created <= now
        )
    hour = start_of(day)
    end = min(start_of(day + timedelta(days=1)), now.astimezone(UTC))
    rate = _conversion_rate(day)
    report_meta: JsonObject = {
        "shop_id": SHOP_ID,
        "day": day.isoformat(),
        **day_bounds(day, now),
    }
    labeled_bots = day >= BOTS_LABELED_FROM
    total_hours = sum(HOURS)
    rows: list[JsonObject] = []
    while hour < end:
        hour_orders = web_orders[hour]
        dice = Dice(("sessions", hour))
        local = hour.astimezone(ZONE)
        expected = sum(web_orders.values()) * HOURS[local.hour] / total_hours / rate
        visits = round(expected * dice.between("visits", 0.8, 1.2))
        rows.extend(_people(report_meta, hour, max(visits, hour_orders), hour_orders))
        bots = round(visits * BOTS * dice.between("bots", 0.5, 1.5))
        if bots:
            rows.append(_row(report_meta, hour, BOT_GROUP, (bots, 0, 0, 0), is_bot=labeled_bots))
        hour += HOUR
    return rows


def _people(
    report_meta: JsonObject,
    hour: datetime,
    visits: int,
    orders: int,
) -> list[JsonObject]:
    """One hour's rows for people, whose completed checkouts are the hour's ``orders``."""
    dice = Dice(("people", hour))
    shares = [group.share for group in GROUPS]
    sessions = split(visits, shares)
    room = list(sessions)
    weights = [session * group.conversion for session, group in zip(sessions, GROUPS, strict=True)]
    done = (
        draw(dice, "orders", orders, weights) if orders and sum(weights) > 0 else [0] * len(GROUPS)
    )
    room = [left - n for left, n in zip(room, done, strict=True)]
    reach = max(0, round(visits * CHECKOUTS * dice.between("checkouts", 0.7, 1.3)) - orders)
    reach = min(reach, sum(room))
    checkouts = _take(dice, "checkouts", reach, room)
    room = [left - n for left, n in zip(room, checkouts, strict=True)]
    add = max(0, round(visits * CARTS * dice.between("carts", 0.8, 1.2)) - orders - reach)
    add = min(add, sum(room))
    carts = _take(dice, "carts", add, room)
    return [
        _row(report_meta, hour, group.names, (s, d + c + a, d + c, d), is_bot=False)
        for group, s, d, c, a in zip(GROUPS, sessions, done, checkouts, carts, strict=True)
        if s
    ]


def split(total: int, weights: Sequence[float]) -> list[int]:
    """Split ``total`` into integers matching ``weights``, rounding larger parts first."""
    scale = total / sum(weights)
    exact = [weight * scale for weight in weights]
    parts = [int(value) for value in exact]
    order = sorted(range(len(weights)), key=lambda i: parts[i] - exact[i])
    for i in order[: total - sum(parts)]:
        parts[i] += 1
    return parts


def draw(
    dice: Dice,
    what: str,
    count: int,
    weights: Sequence[float],
    limits: Sequence[int] | None = None,
) -> list[int]:
    """How many of ``count`` picks each bucket gets by ``weights``, within any ``limits``."""
    chosen = [0] * len(weights)
    for n in range(count):
        eligible = [
            (i, weight)
            for i, weight in enumerate(weights)
            if limits is None or chosen[i] < limits[i]
        ]
        chosen[dice.pick(f"{what} {n}", eligible)] += 1
    return chosen


def _take(dice: Dice, what: str, count: int, left: Sequence[int]) -> list[int]:
    room = list(left)
    for n in range(count):
        room[dice.pick(f"{what} {n}", list(enumerate(room)))] -= 1
    return [before - after for before, after in zip(left, room, strict=True)]


def _row(
    report_meta: JsonObject,
    hour: datetime,
    names: Sequence[str | None],
    counts: Sequence[int],
    *,
    is_bot: bool,
) -> JsonObject:
    return {
        **report_meta,
        "hour_started_at": timestamp(hour),
        **dict(zip(COLUMNS, names, strict=True)),
        "is_bot": is_bot,
        "sessions": counts[0],
        "sessions_with_cart_additions": counts[1],
        "sessions_that_reached_checkout": counts[2],
        "sessions_that_completed_checkout": counts[3],
    }
