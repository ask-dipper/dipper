"""Keep Shopify reads bounded and never apply an incomplete result."""

from pathlib import Path

import pytest

from analytics_ingestion.shopify.client import (
    Budget,
    ExecutionLimits,
    HttpResponse,
    ShopifyClient,
)
from analytics_ingestion.shopify.errors import BudgetExhausted, SourceError
from analytics_ingestion.shopify.order_streams import stream_ids
from tests.shopify_fakes import FakeShop, order
from tests.test_order_source import minute, rows, run
from tests.test_shopify_client import Replies, client, ok


def test_unrelated_ids_cannot_erase_all_orders(tmp_path: Path) -> None:
    shop = FakeShop()
    shop.add(order(1, updated=minute(1)))
    _ = run(tmp_path, shop)
    shop.orders.clear()
    shop.add(order(2, updated=minute(1)))
    with pytest.raises(ValueError, match="could remove all"):
        _ = run(tmp_path, shop, ["order_ids"])
    assert rows(tmp_path, "select count(*) from {s}.orders__lines") == [(1,)]


def test_an_empty_page_with_more_to_come_is_not_an_empty_shop() -> None:
    more = {"hasNextPage": True, "endCursor": "next"}
    reply = ok({"data": {"orders": {"nodes": [], "pageInfo": more}}})
    listed = stream_ids(client(Replies([reply])), "shop", "", lambda _order: True)
    with pytest.raises(SourceError, match="empty but not the last"):
        _ = list(listed)


def test_reject_ignored_search_even_with_complete_data() -> None:
    warning = {"field": "id", "message": "private query"}
    reply = ok({"data": {}, "extensions": {"search": [{"warnings": [warning]}]}})
    with pytest.raises(SourceError, match="search warning for id") as failure:
        client(Replies([reply])).query("query")
    assert "private" not in str(failure.value)


def test_internal_error_discards_partial_data_and_retries() -> None:
    partial = ok(
        {
            "data": {"partial": True},
            "errors": [{"extensions": {"code": "INTERNAL_SERVER_ERROR"}}],
        }
    )
    transport = Replies([partial, ok({"data": {"complete": True}})])
    assert client(transport).query("query") == {"complete": True}
    assert transport.posts == 2


def test_a_server_outage_retries_only_the_same_page_and_discards_partial_data() -> None:
    waits: list[float] = []
    budget = Budget(ExecutionLimits(), sleeper=waits.append)
    partial = ok(
        {
            "data": {"nodes": [{"id": "partial"}]},
            "errors": [{"extensions": {"code": "INTERNAL_SERVER_ERROR"}}],
        }
    )
    page = {"nodes": [{"id": "complete"}]}
    unavailable = HttpResponse(502, None, "17", b"")
    transport = Replies(
        [partial, partial, partial, unavailable, partial, ok({"data": page})]
    )
    shopify = ShopifyClient("fixture.myshopify.com", "fixture", budget, transport)
    assert shopify.query("query", {"after": "next"}) == page
    assert transport.posts == budget.requests_used == 6
    assert len(set(transport.bodies)) == 1
    assert waits == [1.0, 2.0, 5.0, 17.0, 30.0]


def test_longer_backoff_cannot_outlive_the_load() -> None:
    waits: list[float] = []
    budget = Budget(
        ExecutionLimits(max_active_seconds=8),
        clock=lambda: sum(waits),
        sleeper=waits.append,
    )
    transport = Replies([HttpResponse(503, None, None, b"")] * 4)
    shopify = ShopifyClient("fixture.myshopify.com", "fixture", budget, transport)
    with pytest.raises(BudgetExhausted, match="time limit"):
        shopify.query("query")
    assert transport.posts == budget.requests_used == 3
    assert waits == [1.0, 2.0]
