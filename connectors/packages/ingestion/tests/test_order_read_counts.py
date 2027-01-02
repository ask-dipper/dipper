"""Unread listings count even when other orders on the page load."""

from pathlib import Path
from typing import override

from analytics_ingestion.shopify.jsonvalue import JsonObject
from analytics_ingestion.shopify.order_queries import PAGE_SIZE, REFUND_CHILD_PAGE
from tests.shopify_fakes import FakeShop, money, order, refund
from tests.test_order_source import NARROW, SlowFollowUps, minute, run


class MissingRefundShop(SlowFollowUps):
    @override
    def _route(self, query: str, variables: JsonObject) -> JsonObject:
        if "... on Refund { id" in query:
            return {"nodes": [None]}
        return super()._route(query, variables)


def test_concurrent_pages_count_missing_refunds_even_on_a_partial_page(
    tmp_path: Path,
) -> None:
    shop = MissingRefundShop()
    for n in range(1, PAGE_SIZE + 2):
        refunds = [refund(n)] if n in (1, PAGE_SIZE + 1) else []
        shop.add(order(n, updated=minute(1), refunds=refunds))

    report = run(tmp_path, shop, ["orders"], NARROW)

    assert report["orders_unread_listings"] == 2
    assert report["orders_rows"] == PAGE_SIZE - 1
    assert shop.calls.count("orders_page") == 2


def test_an_order_that_vanishes_before_follow_up_is_counted(tmp_path: Path) -> None:
    shop = FakeShop()
    shop.add(order(1, updated=minute(1)))
    shop.on_orders_page = lambda fake: fake.orders.clear()

    report = run(tmp_path, shop, ["orders"], NARROW)

    assert report["orders_unread_listings"] == 1
    assert report["orders_rows"] == 0


class VanishingRefundShop(FakeShop):
    @override
    def _route(self, query: str, variables: JsonObject) -> JsonObject:
        if "node(id: $id) { id ... on Refund" in query:
            return {"node": None}
        return super()._route(query, variables)


def test_an_order_whose_refund_vanishes_between_pages_is_counted(
    tmp_path: Path,
) -> None:
    shop = VanishingRefundShop()
    shop.add(order(1, updated=minute(1), refunds=[refund(1)]))
    shop.add(order(2, updated=minute(1)))
    shop.refund_children["gid://shopify/Refund/1"] = {
        "orderAdjustments": [
            {
                "id": f"gid://shopify/OrderAdjustment/{n}",
                "amountSet": money("1.00"),
                "taxAmountSet": money("0.00"),
            }
            for n in range(REFUND_CHILD_PAGE + 1)
        ]
    }

    report = run(tmp_path, shop, ["orders"], NARROW)

    assert report["orders_unread_listings"] == 1
    assert report["orders_rows"] == 1
