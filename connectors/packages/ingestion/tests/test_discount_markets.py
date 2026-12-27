"""A market restriction belongs to the discount, not to a shipping address."""

from collections.abc import Mapping
from pathlib import Path
from typing import override

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.shopify.client import HttpResponse
from analytics_ingestion.shopify.discount_source import windowed
from analytics_ingestion.shopify.jsonvalue import JsonObject, as_object
from tests.discount_fakes import FakeDiscountShop, app_automatic, basic_code
from tests.duckdb_reads import source_rows
from tests.extras_fakes import nodes_page
from tests.no_sleep import no_sleep
from tests.shopify_fakes import at, graphql_post
from tests.source_environment import write_settings

MARKET = "gid://shopify/Market/"
WINDOW = at("2026-10-01T00:00:00Z"), at("2026-10-01T01:00:00Z")


class Markets(FakeDiscountShop):
    """Only discounts with a market restriction need a Market read."""

    def __init__(self) -> None:
        super().__init__(scopes=["read_discounts", "read_markets"])
        self.markets: dict[str, list[str]] = {}
        self.fault = ""

    def restrict(self, node: JsonObject, ids: list[int]) -> None:
        self.markets[str(node["id"])] = [MARKET + str(n) for n in ids]
        details = as_object(node["discount"], "discount")
        node["discount"] = {
            **details,
            "context": {"__typename": "DiscountMarkets", "marketsCount": len(ids)},
        }
        self.add(node)

    @override
    def post(
        self, url: str, body: bytes, headers: Mapping[str, str], timeout: float
    ) -> HttpResponse:
        del url, headers, timeout
        return graphql_post(body, self._response, enveloped=True)

    def _response(self, query: str, variables: JsonObject) -> JsonObject:
        if "currentAppInstallation" in query:
            self.calls.append("identity")
        if "discountNodes(first:" in query and "updatedAt" in query:
            assert "... on DiscountMarkets { marketsCount }" in query
            assert "markets(first:" not in query
        if "markets(first:" in query and self.fault == "denied":
            context = {"__typename": "DiscountMarkets", "markets": None}
            partial = {"id": variables["id"], "discount": {"context": context}}
            return {
                "data": {"node": partial},
                "errors": [{"extensions": {"code": "ACCESS_DENIED"}}],
            }
        return {"data": self._route(query, variables)}

    @override
    def _follow(self, query: str, variables: JsonObject) -> JsonObject:
        if "markets(first:" not in query:
            return super()._follow(query, variables)
        self.calls.append("markets")
        identity = str(variables["id"])
        start = int(str(variables.get("after") or 0))
        if start and self.fault == "deleted":
            return {"node": None}
        details = as_object(self.discounts[identity]["discount"], "discount")
        assert f"... on {details['__typename']} " in query
        assert "... on DiscountMarkets" in query and "marketsCount" in query
        assert "after: $after" in query and "nodes { id }" in query
        ids = self.markets[identity]
        total = len(ids) + int(start > 0 and self.fault == "changed_count")
        visible = ids[:-1] if self.fault == "short" else ids
        page = nodes_page([{"id": gid} for gid in visible], start, 2)
        current = details["updatedAt"]
        if start and self.fault == "edited":
            current = "2026-10-01T00:45:00Z"
        discount = {
            "__typename": details["__typename"],
            "updatedAt": current,
            "context": {
                "__typename": "DiscountMarkets",
                "marketsCount": total,
                "markets": page,
            },
        }
        return {"node": {"id": identity, "discount": discount}}


def _load(root: Path, shop: Markets) -> None:
    source = windowed(transport=shop, sleeper=no_sleep)
    _ = load(source, write_settings(root), WINDOW, ["discounts"])


def _buyers(root: Path) -> list[tuple[object, ...]]:
    return source_rows(
        root,
        "shopify_discounts",
        "select d.method, d.buyer_selection, b.position, b.buyer_id "
        "from raw_shopify_discounts.discounts d "
        "left join raw_shopify_discounts.discounts__buyers b "
        "using(shop_id, discount_id) order by d.method, b.position",
    )


def test_markets_load_in_order_and_a_changed_list_replaces_every_page(
    tmp_path: Path,
) -> None:
    shop = Markets()
    shop.restrict(basic_code(1), [8, 2, 3, 5, 4])
    shop.restrict(app_automatic(2), [9])
    _load(tmp_path, shop)
    assert shop.calls.count("identity") == 1
    assert shop.calls.count("markets") == 4
    assert _buyers(tmp_path) == [
        ("automatic", "DiscountMarkets", 0, MARKET + "9"),
        *[
            ("code", "DiscountMarkets", i, MARKET + str(n))
            for i, n in enumerate([8, 2, 3, 5, 4])
        ],
    ]
    shop.restrict(basic_code(1), [4])
    shop.add(app_automatic(2))
    _load(tmp_path, shop)
    assert shop.calls.count("markets") == 5
    assert _buyers(tmp_path) == [
        ("automatic", "DiscountBuyerSelectionAll", None, None),
        ("code", "DiscountMarkets", 0, MARKET + "4"),
    ]


@pytest.mark.parametrize(
    "fault", ["short", "changed_count", "edited", "duplicate", "wrong_kind"]
)
def test_bad_market_pages_leave_the_previous_eligibility_intact(
    tmp_path: Path, fault: str
) -> None:
    shop = Markets()
    shop.restrict(basic_code(1), [7])
    _load(tmp_path, shop)
    shop.restrict(basic_code(1), [1, 2, 3])
    shop.fault = fault
    ids = next(iter(shop.markets.values()))
    if fault == "duplicate":
        ids[-1] = ids[0]
    if fault == "wrong_kind":
        ids[-1] = "gid://shopify/Customer/3"
    with pytest.raises(PipelineStepFailed, match="[Mm]arket"):
        _load(tmp_path, shop)
    assert _buyers(tmp_path) == [("code", "DiscountMarkets", 0, MARKET + "7")]


def test_only_the_market_read_needs_market_access(tmp_path: Path) -> None:
    shop = Markets()
    shop.scopes = ["read_discounts"]
    shop.add(basic_code(1))
    _load(tmp_path, shop)
    assert "markets" not in shop.calls
    # A shop may filter both the count and the list instead of sending an error.
    shop.restrict(basic_code(1), [])
    with pytest.raises(PipelineStepFailed, match="read_markets"):
        _load(tmp_path, shop)
    assert "markets" not in shop.calls
    assert _buyers(tmp_path) == [
        ("code", "DiscountCustomers", 0, "gid://shopify/Customer/5")
    ]


def test_denied_market_field_rejects_partial_graphql_data(tmp_path: Path) -> None:
    shop = Markets()
    shop.add(basic_code(1))
    _load(tmp_path, shop)
    shop.restrict(basic_code(1), [4])
    shop.fault = "denied"
    with pytest.raises(PipelineStepFailed, match="read_markets"):
        _load(tmp_path, shop)
    assert _buyers(tmp_path) == [
        ("code", "DiscountCustomers", 0, "gid://shopify/Customer/5")
    ]


def test_deletion_during_market_read_does_not_publish_half_a_discount(
    tmp_path: Path,
) -> None:
    shop = Markets()
    shop.restrict(app_automatic(1), [1, 2, 3])
    shop.add(basic_code(2))
    shop.fault = "deleted"
    _load(tmp_path, shop)
    assert _buyers(tmp_path) == [
        ("code", "DiscountCustomers", 0, "gid://shopify/Customer/5")
    ]
