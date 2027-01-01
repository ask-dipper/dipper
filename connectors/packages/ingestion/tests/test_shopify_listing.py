"""Shopify listings sorted by creation time or ID, past the cursor limit."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field

import pytest

from analytics_ingestion.shopify import extract
from analytics_ingestion.shopify.client import (
    Budget,
    ExecutionLimits,
    HttpResponse,
    ShopifyClient,
)
from analytics_ingestion.shopify.errors import SourceError
from analytics_ingestion.shopify.extract import listing
from analytics_ingestion.shopify.jsonvalue import JsonObject
from tests.no_sleep import no_sleep
from tests.shopify_fakes import graphql_post

DOCUMENT = (
    "query($search: String!, $after: String) { orders(first: 3, after: $after, "
    "query: $search, sortKey: CREATED_AT) { nodes { id createdAt } "
    "pageInfo { hasNextPage endCursor } } }"
)


@dataclass
class Listed:
    """Orders served in the order given, ``(ID, createdAt second)`` pairs, as
    Shopify sorts them by creation to the microsecond: IDs out of order, and a
    second's orders in an order the listing cannot see. ``created_at:>=`` and
    ``id:>N`` searches keep that order, and a cursor is the position after the
    last node of a page within its search."""

    orders: list[tuple[int, int]]
    size: int = 3
    endless: bool = False
    searches: list[str] = field(default_factory=list[str])
    pages: int = 0

    def post(
        self, url: str, body: bytes, headers: Mapping[str, str], timeout: float
    ) -> HttpResponse:
        del url, headers, timeout
        return graphql_post(body, self._route)

    def _route(self, query: str, variables: JsonObject) -> JsonObject:
        self.pages += 1
        search = str(variables["search"])
        after = variables.get("after")
        if after is None:
            self.searches.append(search)
        since = re.search(r'created_at:>="2026-09-30T00:00:([0-9]{2})Z"', search)
        above = re.search(r"id:>([0-9]+)", search)
        matching = [
            (n, second)
            for n, second in self.orders
            if (since is None or second >= int(since[1]))
            and (above is None or n > int(above[1]))
        ]
        start = 0 if after is None or self.endless else int(str(after))
        page = matching[start : start + self.size]
        more = self.endless or start + self.size < len(matching)
        # Customers are listed by ID, orders by creation.
        return {
            ("customers" if "customers(" in query else "orders"): {
                "nodes": [
                    {
                        "id": f"gid://shopify/Order/{n}",
                        "createdAt": f"2026-09-30T00:00:{second:02d}Z",
                    }
                    for n, second in page
                ],
                "pageInfo": {
                    "hasNextPage": more,
                    "endCursor": f"page{self.pages}"
                    if self.endless
                    else str(start + self.size),
                },
            }
        }


def read(shop: Listed, by_id: bool = False) -> list[int]:
    budget = Budget(ExecutionLimits(), sleeper=no_sleep)
    client = ShopifyClient("fixture.myshopify.com", "fixture", budget, shop)
    label = "customers" if by_id else "orders"
    found = listing(client, DOCUMENT.replace("orders", label), label, "")
    return [int(str(node["id"]).rsplit("/", 1)[-1]) for node in found]


@pytest.mark.parametrize(
    ("orders", "by_id"),
    [([(10, 1), (20, 3), (30, 2)], False), ([(10, 1), (30, 1), (20, 1)], True)],
)
def test_a_node_out_of_sorted_order_fails_the_read(
    orders: list[tuple[int, int]], by_id: bool
) -> None:
    with pytest.raises(SourceError, match="did not come in sorted order"):
        _ = read(Listed(orders), by_id)


def test_a_search_that_brings_no_new_order_fails_instead_of_reading_forever(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(extract, "RESTART_AFTER", 6)
    shop = Listed([(10, 1), (20, 1), (30, 1)], endless=True)

    with pytest.raises(SourceError, match="search of orders brought no new node"):
        _ = read(shop)
