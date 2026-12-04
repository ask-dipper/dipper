"""Acme's sessions by landing page, split from its hourly sessions."""

from collections import Counter
from datetime import date, datetime
from typing import TYPE_CHECKING

import pytest
from acme_seed.catalog import PRODUCTS
from acme_seed.landing_pages import acme_landing_pages
from acme_seed.load import ZONE
from acme_seed.sessions import acme_sessions
from acme_test_data import at, required_int, required_str

if TYPE_CHECKING:
    from acme_seed.rows import JsonObject

LATER = at("2026-01-01T00:00:00Z")
COUNTS = ("sessions", "sessions_with_cart_additions", "sessions_that_completed_checkout")
# Before and after Shopify labeled bots, and a day half over.
DAYS = [
    (date(2025, 3, 4), LATER),
    (date(2025, 11, 2), LATER),
    (date(2025, 3, 4), at("2025-03-04T17:30:00Z")),
]


def totals(rows: list[JsonObject]) -> Counter[tuple[bool, str]]:
    """Each count summed, by whether the sessions were people's or bots'."""
    summed = Counter[tuple[bool, str]]()
    for row in rows:
        is_bot = bool(row["is_bot"])
        for name in COUNTS:
            summed[is_bot, name] += required_int(row, name)
    return +summed


@pytest.mark.parametrize(("day", "now"), DAYS)
def test_each_days_pages_add_up_to_its_hourly_sessions(day: date, now: datetime) -> None:
    pages = acme_landing_pages(day, ZONE, now)

    assert totals(pages) == totals(acme_sessions(day, ZONE, now))


@pytest.mark.parametrize(("day", "now"), DAYS)
def test_each_pages_counts_fit_inside_its_sessions(day: date, now: datetime) -> None:
    for row in acme_landing_pages(day, ZONE, now):
        sessions = required_int(row, "sessions")
        carts = required_int(row, "sessions_with_cart_additions")
        assert 0 < sessions <= required_int(row, "pageviews")
        assert required_int(row, "bounces") <= sessions
        assert required_int(row, "sessions_that_completed_checkout") <= carts <= sessions


def test_people_land_only_on_products_already_launched() -> None:
    day = date(2025, 3, 4)
    launched = {f"/products/{product.handle}" for product in PRODUCTS if product.launched <= day}
    paths = {required_str(row, "landing_page_path") for row in acme_landing_pages(day, ZONE, LATER)}

    products = {path for path in paths if path.startswith("/products/")}
    assert products
    assert products <= launched
    assert len(launched) < sum(1 for _ in PRODUCTS)
