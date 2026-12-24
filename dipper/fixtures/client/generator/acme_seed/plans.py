"""How many orders Acme gets each day, and what each order holds (catalog.py says what it sells).

Every number comes from the order's day and its number that day, so a day's orders are the
same whenever they are generated. Sales grow 25% a year from January 2024, with more on Sundays
and Mondays, more in November and December, and 3.5 times as many from Black Friday through
Cyber Monday. Web orders hold more items than in-store ones. Each order's first item is drawn by
what sells that month, and almost half of its later items are ones bought with an earlier item.
About one web order in ten returns an item, and one order in fifty is cancelled. About a third
of orders come from earlier customers, after a wait between orders like the borrowed gift shop's:
most within two months, a few after a year.
"""

from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING

from acme_seed.borrowed import GAP_BUCKETS, GAP_SHARES
from acme_seed.catalog import BY_NUMBER, CENT, OPENED, on_sale, partners
from acme_seed.dice import Dice
from acme_seed.rows import ZONE

if TYPE_CHECKING:
    from collections.abc import Iterator

    from acme_seed.catalog import Product

# Sales grow from here, so a day's orders don't depend on where the generated history starts.
GROWTH_START = date(2024, 1, 1)
ORDERS_A_DAY = 20
YEARLY_GROWTH = 1.25
# Monday is 0.
WEEKDAY = (1.1, 1.0, 1.0, 1.0, 1.0, 0.95, 1.15)
MONTH = {
    1: 0.72,
    2: 0.85,
    3: 0.95,
    4: 1.00,
    5: 1.08,
    6: 1.02,
    7: 0.94,
    8: 1.06,
    9: 1.04,
    10: 1.12,
    11: 1.28,
    12: 1.45,
}
CYBER_WEEKEND = 3.6
CYBER_WEEKEND_DAYS = 4
BF_LEAD_MIN = -7
BF_LEAD_MAX = -4
MARCH = 3
JULY = 7
SOHO_SHARE = 0.35
OUTAGE_DAY = date(2026, 6, 10)
GEAR_GUIDE_START = date(2026, 10, 14)
GEAR_GUIDE_END = date(2026, 10, 16)
RETAIL_LOCATIONS: tuple[tuple[str, str], ...] = (
    ("gid://shopify/Location/9002", "Brooklyn Flagship"),
    ("gid://shopify/Location/9003", "SoHo Pop-Up"),
)
ATTRIBUTION_CHANNELS: tuple[tuple[tuple[str, str, str, str], float], ...] = (
    (("paid_social", "meta", "paid_social", "BFCM_Evergreen_Prospecting"), 0.34),
    (("paid_search", "google", "cpc", "Brand_Shopping_PMax"), 0.24),
    (("tiktok", "tiktok", "paid_social", "UGC_Creator_Prospecting"), 0.14),
    (("email", "klaviyo", "email", "Weekly_Digest_Flows"), 0.12),
    (("organic", "google", "organic", "Organic_Search"), 0.10),
    (("direct", "direct", "none", "Direct_TypeIn"), 0.06),
)
# New York's hours, from midnight: few orders overnight, most at lunch and in the evening.
HOURS = (1, 0.5, 0.3, 0.2, 0.2, 0.4, 1, 2, 3, 4, 4, 5, 6, 6, 5, 4, 4, 5, 6, 7, 7, 6, 4, 2)
CHANNELS = (("web", 0.88), ("pos", 0.12))
FREE_SHIPPING_FROM = Decimal("75.00")
SHIPPING = Decimal("7.95")
PREMIUM_FIRST, PREMIUM_END = 700_000, 700_060
BUDGET_FIRST, BUDGET_END = 800_000, 800_060
# Premium customers buy four times as often as budget ones. Bought equally often, the two are one
# group of frequent buyers to stats.cluster, which then can't tell premium from budget. The groups
# buy every other day, so their fixed baskets make about a quarter of sales, not half. Any less
# often, and stats.cluster mixes premium customers with ordinary frequent buyers.
PLANTED_DAILY = 5
PREMIUM_DAILY = 4
PLANTED_EVERY = 2
RETURNING = 0.35
RETURNS = {"web": 0.1, "pos": 0.04}
CANCELLED = 0.02
HOUR, DAY = 3600, 86400
# How many lines an order has. Web buyers fill baskets toward free shipping, and in-store
# buyers mostly pick up one thing, so web buyers spend more an order.
LINES = {"web": ((1, 0.5), (2, 0.35), (3, 0.15)), "pos": ((1, 0.85), (2, 0.13), (3, 0.02))}
# The share of an order's later items that go with one of its earlier items.
PAIRED = 0.45


@dataclass(frozen=True)
class Item:
    """One line of an order: a product, in a size if it comes in sizes."""

    product: Product
    quantity: int
    size: str | None = None

    @property
    def total(self) -> Decimal:
        """The line's price before discounts."""
        return self.product.price * self.quantity


@dataclass(frozen=True)
class Discount:
    """A discount code that takes a share off every item."""

    code: str
    percent: int

    def of(self, amount: Decimal) -> Decimal:
        """The discount on ``amount``, to the cent."""
        return (amount * self.percent / 100).quantize(CENT)


@dataclass(frozen=True)
class OrderPlan:
    """One order and what happens to it later, if that time has come.

    ``number`` is the order's ID number. A return takes back one item, by its index.
    """

    number: int
    created: datetime
    channel: str
    customer: int
    items: tuple[Item, ...]
    discount: Discount | None = None
    shipping: Decimal = Decimal(0)
    cancelled: datetime | None = None
    returned: tuple[datetime, int] | None = None

    def discount_on(self, item: Item) -> Decimal:
        """What the order's code takes off ``item``."""
        return self.discount.of(item.total) if self.discount else Decimal(0)


def black_friday(year: int) -> date:
    """The day after the fourth Thursday in November."""
    first = date(year, 11, 1)
    return first + timedelta((3 - first.weekday()) % 7 + 22)


def cyber_weekend(day: date) -> bool:
    """Whether ``day`` falls from Black Friday through Cyber Monday."""
    return 0 <= (day - black_friday(day.year)).days < CYBER_WEEKEND_DAYS


def _memorial_day(year: int) -> date:
    """Last Monday in May."""
    day = date(year, 5, 31)
    return day - timedelta(days=day.weekday())


def _labor_day(year: int) -> date:
    """First Monday in September."""
    first = date(year, 9, 1)
    return first + timedelta(days=(7 - first.weekday()) % 7)


def _promo_multiplier(day: date) -> float:
    """Mid-year promotional spikes and shopping weekends."""
    if day == OUTAGE_DAY:
        return 0.38
    if GEAR_GUIDE_START <= day <= GEAR_GUIDE_END:
        return 1.95
    windows = (
        (date(day.year, 2, 11), date(day.year, 2, 14), 1.32),
        (date(day.year, 3, 20), date(day.year, 3, 23), 1.30),
        (date(2026, 3, 5), date(2026, 3, 8), 1.35),
        (_memorial_day(day.year) - timedelta(days=2), _memorial_day(day.year), 1.28),
        (date(day.year, 7, 15), date(day.year, 7, 17), 1.32),
        (_labor_day(day.year) - timedelta(days=2), _labor_day(day.year), 1.28),
    )
    for start, end, mult in windows:
        if start <= day <= end:
            return mult
    return 1.0


def day_multiplier(day: date) -> float:
    """Combined seasonal and calendar multiplier for ``day`` relative to baseline."""
    month_factor = MONTH.get(day.month, 1.0)
    if cyber_weekend(day):
        return month_factor * CYBER_WEEKEND
    bf = black_friday(day.year)
    if BF_LEAD_MIN <= (day - bf).days <= BF_LEAD_MAX:
        return month_factor * 1.55
    if date(day.year, 12, 1) <= day <= date(day.year, 12, 20):
        return month_factor * 1.20
    if day >= date(day.year, 12, 25):
        return month_factor * 0.62
    return month_factor * _promo_multiplier(day)


def _growth(day: date, yearly: float) -> float:
    years: float = (day - GROWTH_START).days / 365.25
    return yearly**years


def ad_spend_multiplier(
    day: date, *, damping: float, gear_guide: float = 1.15, yearly_growth: float = YEARLY_GROWTH
) -> float:
    """How an ad platform's spend on ``day`` compares with its baseline.

    ``damping`` is the share of the store's seasonal swing the spend follows. ``gear_guide``
    replaces that swing while the Gear Guide feature brings organic orders, which don't raise spend.
    """
    in_gear_guide = GEAR_GUIDE_START <= day <= GEAR_GUIDE_END
    season = gear_guide if in_gear_guide else day_multiplier(day)
    return _growth(day, yearly_growth) * (1.0 + (season - 1.0) * damping)


def orders_on(day: date) -> int:
    """How many orders Acme gets on ``day``."""
    count = (
        ORDERS_A_DAY * _growth(day, YEARLY_GROWTH) * WEEKDAY[day.weekday()] * day_multiplier(day)
    )
    return round(count * Dice(("orders", day)).between("noise", 0.85, 1.15))


def order_number(day: date, nth: int) -> int:
    """The ID number of the ``nth`` order on ``day``, counting from 1."""
    return int(f"{day:%Y%m%d}{nth:04d}")


def day_plans(day: date) -> Iterator[OrderPlan]:
    """Every order placed on ``day``."""
    for nth in range(1, orders_on(day) + 1):
        yield plan_order(day, nth)


def plan_order(day: date, nth: int) -> OrderPlan:
    """The ``nth`` order on ``day``."""
    dice = Dice((day, nth))
    created = _placed(dice, day)
    channel = dice.pick("channel", CHANNELS)
    items = basket(dice, day.replace(day=1), channel)
    buyer = customer(day, nth)
    channel, items = planted_purchase(dice, buyer, channel, items)
    discount = _discount(dice, day, channel)
    paid = sum(item.total - (discount.of(item.total) if discount else 0) for item in items)
    plan = OrderPlan(
        order_number(day, nth),
        created,
        channel,
        buyer,
        items,
        discount,
        SHIPPING if channel == "web" and paid < FREE_SHIPPING_FROM else Decimal(0),
    )
    # Planted orders stand, so every planted customer has orders to group.
    if nth > _planted(day) and dice.chance("cancelled", CANCELLED):
        return replace(plan, cancelled=created + _after(dice, "cancel", HOUR, 8 * HOUR))
    if dice.chance("returned", RETURNS[channel]):
        later = created + _after(dice, "return", 7 * DAY, 30 * DAY)
        return replace(plan, returned=(later, int(dice.roll("returned item") * len(items))))
    return plan


def basket(dice: Dice, month: date, channel: str) -> tuple[Item, ...]:
    """An order's items in ``month``, its first day, from ``channel``."""
    products: list[Product] = []
    for n in range(dice.pick("lines", LINES[channel])):
        paired = [pair for product in products for pair in partners(product, month)]
        if paired and dice.chance(f"paired {n}", PAIRED):
            products.append(dice.pick(f"partner {n}", paired))
        else:
            products.append(dice.pick(f"product {n}", on_sale(month)))
    return tuple(
        Item(
            product,
            2 if dice.chance(f"two {n}", 0.15) else 1,
            dice.pick(f"size {n}", product.sizes) if product.sizes else None,
        )
        for n, product in enumerate(products)
    )


def customer(day: date, nth: int) -> int:
    """The customer of the ``nth`` order on ``day``: a new one, or one from an earlier order."""
    planted = _planted(day)
    if nth <= planted:
        # Two planted groups of 60: frequent premium web buyers and occasional budget POS buyers.
        # Each day's orders go to the next customers in the group, so nobody buys twice in a day.
        turn = day.toordinal() // PLANTED_EVERY
        if nth <= PREMIUM_DAILY:
            return PREMIUM_FIRST + (turn * PREMIUM_DAILY + nth) % 60
        return BUDGET_FIRST + (turn * (PLANTED_DAILY - PREMIUM_DAILY) + nth) % 60
    dice = Dice(("customer", day, nth))
    if not _returning(day, nth):
        return order_number(day, nth)
    # A returning buyer comes back after a borrowed wait to an earlier customer's first order.
    # One drawn at a repeat order is a new customer instead, so a few loyal customers don't
    # gather most repeat orders. Planted customers keep their own pace.
    low, high = dice.pick("gap", list(zip(GAP_BUCKETS, GAP_SHARES, strict=True)))
    earlier = day - timedelta(days=int(dice.between("gap days", low, high + 1)))
    if earlier < OPENED:
        return order_number(day, nth)
    skip = _planted(earlier)
    first = skip + 1 + int(dice.roll("order") * (orders_on(earlier) - skip))
    if _returning(earlier, first):
        return order_number(day, nth)
    return order_number(earlier, first)


def _returning(day: date, nth: int) -> bool:
    """Whether the ``nth`` order on ``day``, if it isn't planted, comes from an earlier customer."""
    return Dice(("customer", day, nth)).chance("returning", RETURNING)


def _planted(day: date) -> int:
    """How many of the first orders on ``day`` go to the planted customer groups."""
    return PLANTED_DAILY if day.toordinal() % PLANTED_EVERY == 0 else 0


def _after(dice: Dice, what: str, low: int, high: int) -> timedelta:
    """A wait of whole seconds, like Shopify's timestamps, from ``low`` to ``high`` seconds."""
    return timedelta(seconds=int(dice.between(what, low, high)))


def _placed(dice: Dice, day: date) -> datetime:
    hour = dice.pick("hour", list(enumerate(HOURS)))
    second = int(dice.roll("second") * 3600)
    local = datetime.combine(day, time(hour, second // 60, second % 60), ZONE)
    return local.astimezone(UTC)


def _discount(dice: Dice, day: date, channel: str) -> Discount | None:
    if channel != "web":
        return None
    if day.month in {11, 12} and dice.chance("holiday code", 0.5):
        return Discount("HOLIDAY25", 25)
    if day.month == MARCH and dice.chance("spring code", 0.28):
        return Discount("SPRING15", 15)
    if day.month == JULY and dice.chance("summer code", 0.28):
        return Discount("SUMMER15", 15)
    if dice.chance("welcome code", 0.2):
        return Discount("WELCOME15", 15)
    return None


def order_attribution(plan: OrderPlan) -> tuple[str, str, str, str] | None:
    """Deterministic UTM attribution `(channel, utm_source, utm_medium, campaign)` for web."""
    if plan.channel != "web":
        return None
    return Dice(("attribution", plan.number)).pick("channel", ATTRIBUTION_CHANNELS)


def retail_location(plan: OrderPlan) -> tuple[str, str] | None:
    """Return `(location_id, location_name)` for in-store POS orders."""
    if plan.channel != "pos":
        return None
    idx = int(Dice(("retail", plan.number)).roll("store") >= SOHO_SHARE)
    return RETAIL_LOCATIONS[0 if idx == 0 else 1]


def planted_purchase(
    dice: Dice, buyer: int, channel: str, items: tuple[Item, ...]
) -> tuple[str, tuple[Item, ...]]:
    """Keep the two planted customer groups distinct on repeat visits as well."""
    if PREMIUM_FIRST <= buyer < PREMIUM_END:
        # A $282 order across the house line, so no one product stands out.
        throw, hoodie, tee, tote = (BY_NUMBER[number] for number in (106, 102, 101, 103))
        return "web", (
            Item(throw, 1),
            Item(hoodie, 2, dice.pick("premium hoodie", hoodie.sizes)),
            Item(tee, 1, dice.pick("premium tee", tee.sizes)),
            Item(tote, 1),
        )
    if BUDGET_FIRST <= buyer < BUDGET_END:
        return "pos", (Item(BY_NUMBER[104], 1, "L/XL"),)
    return channel, items
