"""Daily Shopify landing pages report reconciled to Acme's sessions."""

from typing import TYPE_CHECKING

from acme_seed.catalog import on_sale
from acme_seed.dice import Dice
from acme_seed.rows import SHOP_ID, JsonObject, day_bounds
from acme_seed.sessions import BOTS_LABELED_FROM, acme_sessions, split

if TYPE_CHECKING:
    from collections.abc import Sequence
    from datetime import date, datetime
    from zoneinfo import ZoneInfo

HOME = ("Homepage", 0.28, 0.35, 1.0)
PRODUCT = ("Product", 0.44, 0.5, 1.3)
COLLECTION = ("Collection", 0.2, 0.4, 0.9)
OTHERS = (
    (("Page", 0.03, 0.6, 0.3), "/pages/about"),
    (("Blog", 0.03, 0.7, 0.2), "/blogs/journal/how-we-pick-our-gifts"),
    (("Page", 0.02, 0.8, 0.0), "/pages/help"),
)
COLLECTIONS = (("all", 0.4), ("new-arrivals", 0.25), ("sale", 0.2), ("gifts-under-25", 0.15))
DEPTH = (3.5, 5.0)
BOT_HOME, BOT_PRODUCTS = 0.6, 10
COUNTS = ("sessions", "sessions_with_cart_additions", "sessions_that_completed_checkout")

type Page = tuple[str, str]
type Key = tuple[str, str, bool]
type Counts = tuple[int, int, int, int, int]


def acme_landing_pages(
    day: date,
    zone: ZoneInfo,
    now: datetime,
    *,
    sessions_rows: Sequence[JsonObject] | None = None,
) -> list[JsonObject]:
    """The report's rows for ``day`` in ``zone``, as Shopify would show them at ``now``."""
    hours = list(sessions_rows) if sessions_rows is not None else acme_sessions(day, zone, now)
    people = [row for row in hours if row.get("country_code") is not None]
    sessions, carts, done = (_total(people, name) for name in COUNTS)
    bots = _total(hours, "sessions") - sessions
    pages = _pages(day)
    counts: dict[Key, list[int]] = {}
    for page, values in _people(day, pages, (sessions, carts, done)).items():
        _add(counts, (*page, False), values)
    bot_flag = day >= BOTS_LABELED_FROM
    for page, n in _bots(pages, bots).items():
        _add(counts, (*page, bot_flag), (n, n, n, 0, 0))
    day_meta = day_bounds(day, zone, now)
    return [_row(day, day_meta, key, values) for key, values in counts.items() if values[0]]


def _pages(day: date) -> list[tuple[Page, float, float, float]]:
    """Each page, with its share of people's sessions, bounce rate, and conversion."""
    kind, share, bounce, conversion = PRODUCT
    products = on_sale(day.replace(day=1))
    weight = sum(w for _, w in products)
    best = sum(w for _, w in sorted(products, key=lambda item: -item[1])[:4]) / weight
    return [
        ((HOME[0], "/"), HOME[1], HOME[2], HOME[3]),
        *(
            ((kind, f"/products/{product.handle}"), share * w / weight, bounce, conversion)
            for product, w in products
        ),
        (
            (COLLECTION[0], "/collections/best-sellers"),
            COLLECTION[1] * best,
            COLLECTION[2],
            COLLECTION[3],
        ),
        *(
            (
                (COLLECTION[0], f"/collections/{name}"),
                COLLECTION[1] * (1 - best) * w,
                COLLECTION[2],
                COLLECTION[3],
            )
            for name, w in COLLECTIONS
        ),
        *(((other[0], path), other[1], other[2], other[3]) for other, path in OTHERS),
    ]


def _people(
    day: date, pages: Sequence[tuple[Page, float, float, float]], totals: tuple[int, int, int]
) -> dict[Page, Counts]:
    """Each page's people: sessions, bounces, page views, cart additions, completed checkouts."""
    sessions, carts, done = totals
    dice = Dice(("landing_pages", day))
    visits = split(sessions, [share for _, share, _, _ in pages]) if sessions else [0] * len(pages)
    room = list(visits)
    weights = [n * conversion for n, (_, _, _, conversion) in zip(visits, pages, strict=True)]
    completed = _fill_by_kind(dice, "orders", done, (pages, weights, None))
    room = [left - d for left, d in zip(room, completed, strict=True)]
    added = _fill_by_kind(dice, "carts", max(0, carts - done), (pages, weights, room))
    found: dict[Page, Counts] = {}
    for (page, _, bounce, _), n, d, a in zip(pages, visits, completed, added, strict=True):
        if not n:
            continue
        cap = n - d - a
        bounces = min(cap, round(cap * bounce * dice.between(f"bounce {page}", 0.7, 1.3)))
        depth = dice.between(f"depth {page}", *DEPTH)
        views = bounces + round((n - bounces) * depth)
        found[page] = (n, bounces, views, d + a, d)
    return found


def _bots(pages: Sequence[tuple[Page, float, float, float]], bots: int) -> dict[Page, int]:
    """How many bots land on the home page and on each of the best sellers."""
    home, *rest = pages
    best = sorted((page for page in rest if page[0][0] == PRODUCT[0]), key=lambda page: -page[1])[
        :BOT_PRODUCTS
    ]
    targets = [home[0], *(page for page, _, _, _ in best)]
    weights = [BOT_HOME, *((1 - BOT_HOME) / len(best) for _ in best)]
    return dict(zip(targets, split(bots, weights), strict=True))


def _fill_by_kind(
    dice: Dice,
    what: str,
    total: int,
    buckets: tuple[
        Sequence[tuple[Page, float, float, float]],
        Sequence[float],
        Sequence[int] | None,
    ],
) -> list[int]:
    """Spread ``total`` across page kinds in proportion, then among pages by ``weights``."""
    pages, weights, room = buckets
    if not total or not sum(weights):
        return [0] * len(pages)
    kinds = list(dict.fromkeys(page[0][0] for page in pages))
    by_kind = [sum(w for p, w in zip(pages, weights, strict=True) if p[0][0] == k) for k in kinds]
    limits = [
        sum(r for p, r in zip(pages, room, strict=True) if p[0][0] == k)
        if room is not None
        else total
        for k in kinds
    ]
    per_kind = fill(total, by_kind, limits)
    counts = [0] * len(pages)
    for kind, need in zip(kinds, per_kind, strict=True):
        if not need:
            continue
        in_kind = [i for i, p in enumerate(pages) if p[0][0] == kind]
        in_weights = [weights[i] for i in in_kind]
        in_room = [room[i] for i in in_kind] if room is not None else [need] * len(in_kind)
        chosen = _draw_index(dice, f"{what} {kind}", need, in_weights, in_room)
        for index, value in zip(in_kind, chosen, strict=True):
            counts[index] = value
    return counts


def _draw_index(
    dice: Dice,
    what: str,
    need: int,
    available: Sequence[float],
    limits: Sequence[int],
) -> list[int]:
    """Pick ``need`` items from slice buckets proportional to ``available`` within ``limits``."""
    chosen = [0] * len(available)
    for n in range(need):
        eligible = [(i, available[i]) for i in range(len(available)) if chosen[i] < limits[i]]
        picked = dice.pick(f"{what} {n}", eligible)
        chosen[picked] += 1
    return chosen


def fill(total: int, weights: Sequence[float], room: Sequence[int]) -> list[int]:
    """Spread ``total`` across buckets in proportion to ``weights`` without passing ``room``."""
    taken = [0] * len(weights)
    open_indices: list[int] = [i for i, r in enumerate(room) if r > 0 and weights[i] > 0]
    while total > 0 and open_indices:
        parts = split(total, [weights[i] for i in open_indices])
        gained = 0
        for i, add in zip(open_indices, parts, strict=True):
            step = min(add, room[i] - taken[i])
            taken[i] += step
            gained += step
        total -= gained
        if gained == 0:
            break
        open_indices = [i for i in open_indices if taken[i] < room[i]]
    return taken


def _add(counts: dict[Key, list[int]], key: Key, values: Counts) -> None:
    slot = counts.setdefault(key, [0, 0, 0, 0, 0])
    for i, value in enumerate(values):
        slot[i] += value


def _total(rows: Sequence[JsonObject], name: str) -> int:
    return sum(value for row in rows if isinstance(value := row.get(name), int))


def _row(day: date, day_meta: JsonObject, key: Key, values: Sequence[int]) -> JsonObject:
    kind, path, is_bot = key
    sessions, bounces, views, carts, done = values
    return {
        "shop_id": SHOP_ID,
        "day": day.isoformat(),
        **day_meta,
        "landing_page_type": kind,
        "landing_page_path": path,
        "is_bot": is_bot,
        "sessions": sessions,
        "bounces": bounces,
        "pageviews": views,
        "sessions_with_cart_additions": carts,
        "sessions_that_completed_checkout": done,
    }
