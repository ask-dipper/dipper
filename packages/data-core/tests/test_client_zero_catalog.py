"""Acme's catalog: the products it sells, and the patterns borrowed from a real gift shop."""

from collections import Counter
from datetime import date, timedelta
from typing import TYPE_CHECKING

from acme_seed.borrow import gap_shares, title
from acme_seed.catalog import BY_NUMBER, PRODUCTS, product_type
from acme_seed.load import ZONE
from acme_seed.plans import day_plans

if TYPE_CHECKING:
    from acme_seed.plans import OrderPlan


def plans_from(first: date, last: date) -> list[OrderPlan]:
    """Every order placed from ``first`` through ``last``."""
    days = (last - first).days + 1
    return [plan for n in range(days) for plan in day_plans(first + timedelta(n), ZONE)]


def test_the_catalog_has_the_house_line_and_the_borrowed_gifts() -> None:
    assert len(PRODUCTS) == 189
    assert len({product.handle for product in PRODUCTS}) == len(PRODUCTS)
    assert BY_NUMBER[1001].title == "White Hanging Heart T-light Holder"
    assert BY_NUMBER[1001].product_type == "Candles & Lighting"
    without_cost = sum(product.cost is None for product in PRODUCTS)
    assert 5 < without_cost < 30
    assert all(product.price >= product.cost for product in PRODUCTS if product.cost)


def test_a_gifts_type_comes_from_its_name() -> None:
    assert product_type("Paper Chain Kit 50's Christmas") == "Holiday"
    assert product_type("Wicker Star") == "Home Decor"


def test_no_order_holds_a_product_before_it_launches() -> None:
    late = [product for product in PRODUCTS if product.launched > date(2025, 1, 1)]
    assert len(late) > 50
    for plan in plans_from(date(2025, 1, 1), date(2025, 12, 31)):
        day = plan.created.astimezone(ZONE).date()
        assert all(item.product.launched <= day for item in plan.items)


def test_apparel_comes_in_sizes_each_with_its_own_variant() -> None:
    tee = BY_NUMBER[101]
    assert [tee.variant(size) for size, _ in tee.sizes] == [1011, 1012, 1013, 1014, 1015]
    assert tee.sku("M") == "ACME-101-M"
    sizes = Counter(
        item.size
        for plan in plans_from(date(2025, 3, 1), date(2025, 3, 31))
        for item in plan.items
        if item.product.number == tee.number
    )
    assert set(sizes) == {"XS", "S", "M", "L", "XL"}
    assert sizes["M"] > 2 * sizes["XS"]
    assert BY_NUMBER[105].variant(None) == 1050


def test_borrowed_pairs_sell_together_more_than_chance() -> None:
    plans = plans_from(date(2025, 6, 1), date(2025, 12, 31))
    baskets = [{item.product.title for item in plan.items} for plan in plans]
    white, red = "White Hanging Heart T-light Holder", "Red Hanging Heart T-light Holder"
    alone = Counter(name for basket in baskets for name in basket)
    together = sum({white, red} <= basket for basket in baskets)
    assert together > 10 * alone[white] * alone[red] / len(plans)


def test_borrow_writes_names_as_a_shop_would() -> None:
    assert title("PARTY BUNTING") == "Party Bunting"
    assert gap_shares([1, 3, 8, 800]) == [0.6667, 0.3333, 0, 0, 0, 0, 0, 0]
