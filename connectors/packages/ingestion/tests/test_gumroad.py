"""Gumroad reads products, sales, payouts and per-product subscribers through
its v2 REST API, authenticated with a Bearer access token."""

import json
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from dlt.pipeline.exceptions import PipelineStepFailed
from requests.adapters import HTTPAdapter

from analytics_ingestion.gumroad.source import GUMROAD
from analytics_ingestion.kit.windowed import load
from tests.duckdb_reads import source_rows
from tests.source_environment import GUMROAD_TOKEN, write_settings

START = datetime(2026, 12, 5, 7, tzinfo=UTC)
END = START + timedelta(days=1)
Record = dict[str, object]


def product(key: str, **changes: object) -> Record:
    return {
        "id": key,
        "name": f"Product {key}",
        "custom_permalink": f"slug-{key}",
        "short_url": f"https://creator.gumroad.com/l/{key}",
        "published": True,
        "deleted": False,
        "price": 1500,
        "currency": "usd",
        "customizable_price": False,
        "require_shipping": False,
        "max_purchase_count": None,
        "subscription_duration": "monthly",
        "is_tiered_membership": True,
        "is_preorder": False,
        "is_in_preorder_state": False,
        "release_at": None,
        "sales_count": 12,
        "sales_usd_cents": 18000,
        "taxonomy_id": 123,
        "category": "design/ui",
        "category_label": "UI",
        "tags": ["design", "kit"],
        "recurrences": ["monthly", "yearly"],
        "custom_html": "<p>ignored</p>",
        **changes,
    }


def sale(
    key: str, product_id: str, when: datetime = START, **changes: object
) -> Record:
    return {
        "id": key,
        "order_id": 1001,
        "seller_id": "seller-1",
        "product_id": product_id,
        "product_name": f"Product {product_id}",
        "product_permalink": f"slug-{product_id}",
        "purchaser_id": "buyer-1",
        "email": "buyer@example.invalid",
        "subscription_id": "sub-1",
        "license_id": "lic-1",
        "license_key": "SECRET-LICENSE-KEY",
        "created_at": when.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "currency": "usd",
        "price": 1500,
        "gumroad_fee": 150,
        "tax_cents": 120,
        "shipping_cents": 0,
        "variants_price_cents": 0,
        "tip_cents": 200,
        "processor_fee_cents": 45,
        "processor_fee_currency": "usd",
        "amount_refundable_in_currency": "15.00",
        "buyer_presentment": {
            "currency": "cad",
            "price_cents": 2100,
            "tip_cents": 280,
            "seller_tax_cents": 100,
            "gumroad_tax_cents": 68,
        },
        "tax_label": "GST",
        "tax_included_in_price": False,
        "payment_processor": "stripe_connect",
        "processor_transaction_id": "ch_123",
        "quantity": 1,
        "paid": False,
        "refunded": False,
        "partially_refunded": False,
        "chargedback": False,
        "disputed": False,
        "cancelled": False,
        "ended": False,
        "is_recurring_billing": True,
        "variants": {"Tier": "Pro"},
        "utm_source": "newsletter",
        "card": {"visual": "4242", "type": "visa"},
        "zip_code": "80202",
        "custom_fields": {"Handle": "@buyer"},
        **changes,
    }


def payout(key: str | None, when: datetime = START, **changes: object) -> Record:
    return {
        "id": key,
        "amount": "150.25",
        "currency": "USD",
        "status": "payable",
        "created_at": when.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "processed_at": None,
        "payment_processor": "stripe",
        "bank_account_visual": "**** 4242",
        "paypal_email": "creator@example.invalid",
        **changes,
    }


def subscriber(
    key: str, product_id: str, when: datetime = START, **changes: object
) -> Record:
    return {
        "id": key,
        "product_id": product_id,
        "product_name": f"Product {product_id}",
        "user_id": "usr-1",
        "user_email": "sub@example.invalid",
        "email": "sub@example.invalid",
        "status": "alive",
        "recurrence": "monthly",
        "charge_occurrence_count": 3,
        "created_at": when.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "user_requested_cancellation_at": None,
        "cancelled_at": None,
        "ended_at": None,
        "failed_at": None,
        "free_trial_ends_at": None,
        "purchase_ids": ["sale-1", "sale-2"],
        "license_key": "SUB-SECRET-KEY",
        **changes,
    }


class FakeGumroad:
    """In-memory Gumroad v2 API with cursor pagination of two rows per page."""

    page_size = 2

    def __init__(
        self,
        products: list[Record],
        sales: list[Record],
        payouts: list[Record],
        subscribers: dict[str, list[Record]],
    ) -> None:
        self.products = products
        self.sales = sales
        self.payouts = payouts
        self.subscribers = subscribers
        self.requests: list[tuple[str, dict[str, str]]] = []
        self.fail_once_status: int | None = None

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "FakeGumroad":
        def send(
            _: HTTPAdapter, request: requests.PreparedRequest, **__: object
        ) -> requests.Response:
            response = requests.Response()
            response.request = request
            response.url = request.url or ""
            if self.fail_once_status is not None:
                response.status_code = self.fail_once_status
                self.fail_once_status = None
                response.headers["Retry-After"] = "0"
                response.raw = BytesIO(b'{"success": false}')
                return response
            response.status_code = 200
            response.raw = BytesIO(json.dumps(self.answer(request)).encode())
            return response

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def answer(self, request: requests.PreparedRequest) -> Record:
        assert request.headers["Authorization"] == f"Bearer {GUMROAD_TOKEN}"
        url = urlsplit(request.url or "")
        assert url.hostname == "api.gumroad.com"
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        self.requests.append((url.path, query))
        if url.path == "/v2/products":
            return self._page("products", self.products, query)
        if url.path == "/v2/sales":
            assert "after" in query and "before" in query
            return self._page("sales", self.sales, query)
        if url.path == "/v2/payouts":
            assert query.get("include_upcoming") == "false"
            assert "after" in query and "before" in query
            return self._page("payouts", self.payouts, query)
        if url.path.startswith("/v2/products/") and url.path.endswith("/subscribers"):
            assert query.get("paginated") == "true"
            product_id = url.path.split("/")[3]
            return self._page(
                "subscribers", self.subscribers.get(product_id, []), query
            )
        raise AssertionError(f"Unexpected Gumroad path: {url.path}")

    def _page(self, field: str, items: list[Record], query: dict[str, str]) -> Record:
        start = int(query.get("page_key", "0"))
        chunk = items[start : start + self.page_size]
        body: Record = {"success": True, field: chunk}
        if start + self.page_size < len(items):
            body["next_page_key"] = str(start + self.page_size)
        return body


def test_gumroad_retries_rate_limit_and_rejects_unsuccessful_200(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_settings(tmp_path)
    api = FakeGumroad(
        products=[product("p1")], sales=[], payouts=[], subscribers={}
    ).install(monkeypatch)
    api.fail_once_status = 429

    result = load(GUMROAD, env, (START, END), tables=["products"])
    assert result["products_rows"] == 1

    def bad_200(
        _: HTTPAdapter, request: requests.PreparedRequest, **__: object
    ) -> requests.Response:
        response = requests.Response()
        response.status_code = 200
        response.request = request
        response.url = request.url or ""
        response.raw = BytesIO(
            json.dumps(
                {"success": False, "message": f"Denied {GUMROAD_TOKEN}"}
            ).encode()
        )
        return response

    monkeypatch.setattr(HTTPAdapter, "send", bad_200)
    with pytest.raises(
        PipelineStepFailed, match="without a successful list of products"
    ) as caught:
        _ = load(GUMROAD, env, (START, END), tables=["products"])
    assert GUMROAD_TOKEN not in str(caught.value)
    # Failed snapshot read leaves the earlier loaded snapshot intact and recovers.
    assert source_rows(tmp_path, "gumroad", "select id from raw_gumroad.products") == [
        ("p1",)
    ]
    api.products = [product("p1"), product("p2")]
    _ = api.install(monkeypatch)
    recovered = load(GUMROAD, env, (START, END), tables=["products"])
    assert recovered["products_rows"] == 2


def test_gumroad_rejects_non_json_and_missing_required_fields(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_settings(tmp_path)

    def non_json_200(
        _: HTTPAdapter, request: requests.PreparedRequest, **__: object
    ) -> requests.Response:
        response = requests.Response()
        response.status_code = 200
        response.request = request
        response.url = request.url or ""
        response.raw = BytesIO(b"<html>bad gateway</html>")
        return response

    monkeypatch.setattr(HTTPAdapter, "send", non_json_200)
    with pytest.raises(PipelineStepFailed):
        _ = load(GUMROAD, env, (START, END), tables=["products"])

    # A payout missing the "id" key entirely (not an explicit null placeholder)
    # must fail instead of being silently dropped.
    bad_payout = payout("pay1")
    del bad_payout["id"]
    _ = FakeGumroad(
        products=[], sales=[], payouts=[bad_payout], subscribers={}
    ).install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match="without id"):
        _ = load(GUMROAD, env, (START, END), tables=["payouts"])

    # A sale missing required created_at must fail.
    bad_sale = sale("s1", "p1")
    del bad_sale["created_at"]
    _ = FakeGumroad(products=[], sales=[bad_sale], payouts=[], subscribers={}).install(
        monkeypatch
    )
    with pytest.raises(PipelineStepFailed, match="without created_at"):
        _ = load(GUMROAD, env, (START, END), tables=["sales"])
