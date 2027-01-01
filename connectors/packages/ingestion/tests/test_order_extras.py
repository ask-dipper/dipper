"""An order's fulfillment and attribution data, read with each order page."""

from __future__ import annotations

from pathlib import Path
from typing import override

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.shopify.jsonvalue import JsonObject, as_object
from analytics_ingestion.shopify.order_queries import (
    EXTRA_LINE_PAGE,
    FULFILLMENT_LIMIT,
)
from tests.extras_fakes import fulfillment, fulfillment_order, rich_extras
from tests.shopify_fakes import FakeShop, order
from tests.test_order_source import minute, rows, run

ORDER = "gid://shopify/Order/1"


def rich_shop() -> FakeShop:
    shop = FakeShop()
    shop.add(order(1, updated=minute(1)))
    shop.extras[ORDER] = rich_extras()
    return shop


def test_attribution_lands_on_the_order(tmp_path: Path) -> None:
    run(tmp_path, rich_shop())
    assert rows(
        tmp_path,
        "select note, app_name, channel_app_title, journey_ready,"
        " journey_days_to_conversion, first_visit_source, first_visit_utm_campaign,"
        " first_visit_utm_medium, last_visit_source, last_visit_utm_source"
        " from {s}.orders",
    ) == [
        (
            "Gift wrap, please",
            "Online Store",
            "Online Store",
            True,
            2,
            "google",
            "fall_sale",
            "cpc",
            "email",
            None,
        )
    ]


def test_an_order_that_changes_before_its_extras_waits(tmp_path: Path) -> None:
    shop = rich_shop()
    shop.add(order(2, updated=minute(2)))
    shop.extras[ORDER]["updatedAt"] = minute(59)
    report = run(tmp_path, shop)
    assert report["orders_rows"] == 1
    assert rows(tmp_path, "select order_id from {s}.orders") == [
        ("gid://shopify/Order/2",)
    ]


def test_many_fulfillments_paginate_through_fulfillment_orders(tmp_path: Path) -> None:
    shop = rich_shop()
    total = FULFILLMENT_LIMIT + 15
    items = [
        fulfillment(n, lines=EXTRA_LINE_PAGE + 1 if n == total else 1)
        for n in range(1, total + 1)
    ]
    shared = items[0]
    first_fo = fulfillment_order(1)
    first_fo["fulfillments"] = items[:30]
    second_fo = fulfillment_order(2)
    second_fo["fulfillments"] = [shared, *items[30:]]
    shop.extras[ORDER]["fulfillmentOrders"] = [first_fo, second_fo]
    shop.extras[ORDER]["fulfillments"] = items
    report = run(tmp_path, shop)
    assert report["orders_rows"] == 1
    assert rows(tmp_path, "select count(*) from {s}.orders__fulfillments") == [(total,)]
    assert rows(tmp_path, "select count(*) from {s}.orders__fulfillments__lines") == [
        (total + EXTRA_LINE_PAGE,)
    ]


@pytest.mark.parametrize(
    ("field", "message"),
    [
        ("order", "missing: order"),
        ("node", "missing: node"),
        ("id", "another identity"),
    ],
)
def test_an_incomplete_fulfillment_page_fails_the_load(
    tmp_path: Path, field: str, message: str
) -> None:
    class BadPage(FakeShop):
        @override
        def _route(self, query: str, variables: JsonObject) -> JsonObject:
            page = super()._route(query, variables)
            if field in page:
                return {}
            if field == "id" and "node" in page:
                node = as_object(page["node"], "node")
                return {"node": {**node, "id": "gid://shopify/FulfillmentOrder/2"}}
            return page

    shop = BadPage()
    shop.add(order(1, updated=minute(1)))
    items = [fulfillment(n) for n in range(1, FULFILLMENT_LIMIT + 2)]
    owner = {**fulfillment_order(1), "fulfillments": items}
    shop.extras[ORDER] = {"fulfillmentOrders": [owner], "fulfillments": items}
    with pytest.raises(PipelineStepFailed, match=message):
        _ = run(tmp_path, shop)


def test_unverified_fulfillments_fail_the_run(tmp_path: Path) -> None:
    shop = rich_shop()
    shop.extras[ORDER]["fulfillments"] = [
        fulfillment(n) for n in range(1, FULFILLMENT_LIMIT + 5)
    ]
    with pytest.raises(PipelineStepFailed, match="fulfillments"):
        run(tmp_path, shop)
