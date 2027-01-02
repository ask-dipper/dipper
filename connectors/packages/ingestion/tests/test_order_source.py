"""Shopify orders: windowed on updated_at and merged, with an ID snapshot that
prunes deleted orders."""

from __future__ import annotations

import threading
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import override

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import Metadata, load
from analytics_ingestion.shopify.client import HttpResponse
from analytics_ingestion.shopify.jsonvalue import JsonObject, objects
from analytics_ingestion.shopify.order_queries import (
    ID_PAGE_SIZE,
)
from analytics_ingestion.shopify.order_source import windowed
from tests.duckdb_reads import source_rows
from tests.no_sleep import no_sleep
from tests.shopify_fakes import FakeShop, money, order
from tests.source_environment import write_settings
from tests.test_shopify_economics import rich_shop, sale

WINDOW = (datetime(2026, 10, 1, tzinfo=UTC), datetime(2026, 10, 1, 1, tzinfo=UTC))
NARROW = (datetime(2026, 10, 1, tzinfo=UTC), datetime(2026, 10, 1, 0, 10, tzinfo=UTC))


def run(
    root: Path,
    shop: FakeShop,
    tables: list[str] | None = None,
    window: tuple[datetime, datetime] = WINDOW,
) -> Metadata:
    source = windowed(transport=shop, sleeper=no_sleep)
    return load(source, write_settings(root), window, tables)


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "shopify_orders", sql.replace("{s}", "raw_shopify_orders"))


def minute(n: int) -> str:
    return f"2026-10-01T00:{n:02d}:00Z"


def test_an_order_deleted_in_shopify_is_pruned_with_its_children(
    tmp_path: Path,
) -> None:
    shop = FakeShop()
    for number in range(1, ID_PAGE_SIZE + 2):
        shop.add(order(number, updated=minute(1)))
    _ = run(tmp_path, shop)
    del shop.orders["gid://shopify/Order/2"]

    report = run(tmp_path, shop, ["order_ids"])

    assert report["order_ids_rows"] == ID_PAGE_SIZE
    assert shop.calls.count("ids_page") == 3  # Two pages, then one.
    assert rows(tmp_path, "select count(*) from {s}.orders") == [(ID_PAGE_SIZE,)]
    assert rows(
        tmp_path,
        "select count(*) from {s}.orders__lines where order_id like '%/2'",
    ) == [(0,)]


def test_an_order_with_unverified_transactions_fails_the_load(
    tmp_path: Path,
) -> None:
    shop = FakeShop()
    shop.add(order(1, updated=minute(1)))
    bad = order(2, updated=minute(2))
    bad["transactionsCount"] = {"count": 3, "precision": "EXACT"}
    shop.add(bad)

    with pytest.raises(PipelineStepFailed, match="transactions_unverified"):
        _ = run(tmp_path, shop)


@pytest.mark.parametrize(
    ("field", "value"),
    [("totalPriceSet", money("not-a-number")), ("transactionsCount", None)],
)
def test_an_order_that_breaks_the_field_contract_fails_the_load(
    field: str, value: object, tmp_path: Path
) -> None:
    shop = FakeShop()
    bad = order(1, updated=minute(1))
    bad[field] = value
    shop.add(bad)

    with pytest.raises(PipelineStepFailed, match=f"Order/1: .*{field}"):
        _ = run(tmp_path, shop)


def test_a_retail_order_loads_the_location_it_was_made_at(tmp_path: Path) -> None:
    shop = FakeShop()
    pos = order(1, updated=minute(1))
    pos["sourceName"] = "pos"
    pos["retailLocation"] = {"id": "gid://shopify/Location/4", "name": "Flagship"}
    shop.add(pos)
    # Online orders, and draft POS orders marked paid in Admin, have none.
    shop.add(order(2, updated=minute(2)))

    _ = run(tmp_path, shop, ["orders"])

    assert rows(
        tmp_path,
        "select order_id, retail_location_id, retail_location_name "
        "from {s}.orders order by order_id",
    ) == [
        ("gid://shopify/Order/1", "gid://shopify/Location/4", "Flagship"),
        ("gid://shopify/Order/2", None, None),
    ]


@pytest.mark.parametrize(
    "location",
    [
        "missing",
        {"id": "gid://shopify/Location/4"},
        {"id": "gid://shopify/Product/4", "name": "Flagship"},
    ],
)
def test_an_order_without_a_whole_retail_location_fails_the_load(
    tmp_path: Path, location: object
) -> None:
    shop = FakeShop()
    bad = order(1, updated=minute(1))
    if location == "missing":
        del bad["retailLocation"]
    else:
        bad["retailLocation"] = location
    shop.add(bad)

    with pytest.raises(PipelineStepFailed, match="retailLocation|string: name"):
        _ = run(tmp_path, shop, ["orders"])


def test_a_missing_locations_scope_fails_the_run(tmp_path: Path) -> None:
    shop = FakeShop()
    shop.add(order(1, updated=minute(1)))
    shop.scopes = sorted(set(shop.scopes) - {"read_locations"})

    with pytest.raises(PipelineStepFailed, match="read_locations"):
        _ = run(tmp_path, shop, ["orders"])


@pytest.mark.parametrize(
    "connection", ["agreements", "shippingLines", "discountApplications"]
)
def test_duplicate_commercial_children_fail_the_load(
    tmp_path: Path, connection: str
) -> None:
    shop = rich_shop()
    values = objects(shop.orders["gid://shopify/Order/1"][connection], connection)
    shop.orders["gid://shopify/Order/1"][connection] = [*values, values[0]]

    with pytest.raises(PipelineStepFailed, match="duplicate"):
        _ = run(tmp_path, shop, ["orders"])


def test_a_repeated_sale_across_pages_fails_the_load(tmp_path: Path) -> None:
    shop = rich_shop()
    source = shop.orders["gid://shopify/Order/1"]
    agreements = objects(source["agreements"], "agreements")
    sales = objects(agreements[0]["sales"], "sales")
    agreements[0]["sales"] = [*sales, sales[0]]
    source["agreements"] = agreements

    with pytest.raises(PipelineStepFailed, match="duplicate sales"):
        _ = run(tmp_path, shop, ["orders"])


class SlowFollowUps(FakeShop):
    """A shop whose follow-up reads of one page wait for another page's, so a
    load that completes pages one after another never gets past the first."""

    def __init__(self) -> None:
        super().__init__()
        self.meeting = threading.Barrier(2, timeout=10)

    @override
    def post(
        self, url: str, body: bytes, headers: Mapping[str, str], timeout: float
    ) -> HttpResponse:
        if b"customerJourneySummary" in body:
            _ = self.meeting.wait()
        return super().post(url, body, headers, timeout)


def test_eight_sales_in_one_agreement_need_no_sales_page_follow_up(
    tmp_path: Path,
) -> None:
    shop = FakeShop()
    source = order(1, updated=minute(1))
    source["agreements"] = [
        {
            "__typename": "OrderAgreement",
            "id": "gid://shopify/SalesAgreement/1",
            "reason": "ORDER",
            "happenedAt": "2026-10-01T00:00:00Z",
            "sales": [sale(n) for n in range(8)],
        }
    ]
    shop.add(source)
    report = run(tmp_path, shop, ["orders"])
    assert report["orders_rows"] == 1
    assert rows(tmp_path, "select count(*) from {s}.orders__agreements__sales") == [
        (8,)
    ]
    assert "sales_page" not in shop.calls


class ParallelIdsShop(FakeShop):
    """A shop whose second and third ``ids_page`` reads wait for each other,
    so a sequential ``order_ids`` listing never finishes."""

    def __init__(self) -> None:
        super().__init__()
        self.meeting = threading.Barrier(2, timeout=5)
        self._lock = threading.Lock()
        self._seen = 0

    @override
    def post(
        self, url: str, body: bytes, headers: Mapping[str, str], timeout: float
    ) -> HttpResponse:
        if f"orders(first: {ID_PAGE_SIZE},".encode() in body:
            with self._lock:
                self._seen += 1
                should_wait = self._seen in (2, 3)
            if should_wait:
                _ = self.meeting.wait()
        return super().post(url, body, headers, timeout)


def test_order_ids_snapshot_lists_created_at_slices_side_by_side(
    tmp_path: Path,
) -> None:
    shop = ParallelIdsShop()
    total = ID_PAGE_SIZE + 20
    for n in range(1, total + 1):
        day = 1 + (n % 20)
        hour = n % 24
        shop.add(
            order(
                n,
                created=f"2026-09-{day:02d}T{hour:02d}:00:00Z",
                updated=minute(1),
            )
        )

    report = run(tmp_path, shop, ["order_ids"])

    assert report["order_ids_rows"] == total
    assert rows(tmp_path, "select count(distinct order_id) from {s}.order_ids") == [
        (total,)
    ]
    # 19-day span splits into 64 slices + open tail + page 1 = 66 ids_page calls.
    assert shop.calls.count("ids_page") > 20


class NoNewestOrderShop(FakeShop):
    """A shop that lists more than one page of order IDs, then answers the
    question of which matching order is newest with none."""

    @override
    def _route_orders(self, query: str, variables: JsonObject) -> JsonObject:
        if "sortKey: CREATED_AT, reverse: true" in query:
            return {"orders": {"nodes": []}}
        return super()._route_orders(query, variables)


def test_an_ids_snapshot_shopify_gives_no_end_for_fails_and_prunes_nothing(
    tmp_path: Path,
) -> None:
    shop = NoNewestOrderShop()
    total = ID_PAGE_SIZE + 20
    for n in range(1, total + 1):
        created = f"2026-09-{1 + n % 20:02d}T{n % 24:02d}:00:00Z"
        shop.add(order(n, created=created, updated=minute(1)))
    _ = run(tmp_path, shop, ["orders"])

    with pytest.raises(PipelineStepFailed, match="newest order"):
        _ = run(tmp_path, shop, ["order_ids"])

    assert rows(tmp_path, "select count(*) from {s}.orders") == [(total,)]
