"""PayPal POS reads purchases and account transactions by the time they
happened, signed in with a token it trades the API key for."""

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.paypal_pos.source import PAYPAL_POS
from tests.duckdb_reads import source_rows
from tests.source_environment import PAYPAL_POS_KEY, write_settings

START = datetime(2026, 12, 5, 7, tzinfo=UTC)
END = START + timedelta(days=1)
Record = dict[str, object]


def purchase(key: str, when: datetime = START, **changes: object) -> Record:
    return {
        "source": "POS",
        "purchaseUUID": f"deprecated-{key}",
        "purchaseUUID1": key,
        "timestamp": when.strftime("%Y-%m-%dT%H:%M:%S.069+0000"),
        "purchaseNumber": 7,
        "amount": 10700,
        "vatAmount": 700,
        "country": "US",
        "currency": "USD",
        "userDisplayName": "Ada Example",
        "gpsCoordinates": {"longitude": -111.891234, "latitude": 40.761234},
        "refund": False,
        "refunded": True,
        "products": [
            {
                "quantity": "2",
                "type": "PRODUCT",
                "name": "Print",
                "sku": "P-1",
                "unitPrice": 5000,
                "vatPercentage": 7.0,
                "comment": "Call Ada",
            }
        ],
        "discounts": [{"name": "Market", "percentage": 10, "value": 1000}],
        "payments": [
            {
                "uuid": f"{key}-card",
                "amount": 10700,
                "type": "IZETTLE_CARD",
                "attributes": {"maskedPan": "411111******1111", "cardType": "VISA"},
            }
        ],
        **changes,
    }


def moved(payment: str, kind: str, amount: int, when: datetime = START) -> Record:
    return {
        "timestamp": when.strftime("%Y-%m-%dT%H:%M:%S.309+0000"),
        "amount": amount,
        "originatorTransactionType": kind,
        "originatingTransactionUuid": payment,
    }


class FakePayPalPos:
    """The three hosts, two purchases a page and an empty page at the end."""

    def __init__(self, purchases: list[Record], money: list[Record]) -> None:
        self.purchases = purchases
        self.money = money
        self.asked: list[tuple[str | None, str | None]] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "FakePayPalPos":
        def send(
            _: HTTPAdapter, request: requests.PreparedRequest, **__: object
        ) -> requests.Response:
            response = requests.Response()
            response.status_code = 200
            response.request = request
            response.url = request.url or ""
            response._content = json.dumps(self.answer(request)).encode()  # pyright: ignore[reportPrivateUsage]  # requests has no public setter for a response body.
            return response

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def answer(self, request: requests.PreparedRequest) -> Record:
        url = urlsplit(request.url or "")
        self.asked.append((request.method, url.hostname))
        if url.hostname == "oauth.zettle.com":
            assert parse_qs(str(request.body)) == {
                "grant_type": ["urn:ietf:params:oauth:grant-type:jwt-bearer"],
                "client_id": ["fixture-client"],
                "assertion": [PAYPAL_POS_KEY],
            }
            return {"access_token": "two-hour-token", "expires_in": 7200}
        assert request.headers["Authorization"] == "Bearer two-hour-token"
        query = {name: values[0] for name, values in parse_qs(url.query).items()}
        if url.hostname == "purchase.izettle.com":
            found = within(self.purchases, query["startDate"], query["endDate"])
            first = int(query.get("lastPurchaseHash", 0))
            page: Record = {"purchases": found[first : first + 2]}
            return {**page, "lastPurchaseHash": str(first + 2)}
        assert url.hostname == "finance.izettle.com"
        # Its times have no zone.
        assert len(query["start"]) == len("2026-12-05T07:00:00")
        found = within(self.money, query["start"] + "Z", query["end"] + "Z")
        first = int(query["offset"])
        return {"data": found[first : first + int(query["limit"])]}


def within(records: list[Record], start: str, end: str) -> list[Record]:
    low, high = datetime.fromisoformat(start), datetime.fromisoformat(end)
    return [
        record
        for record in records
        if low <= datetime.fromisoformat(str(record["timestamp"])) < high
    ]


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "paypal_pos", sql)


def test_a_window_loads_its_purchases_refunds_and_fees_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    refund = purchase(
        "refund",
        START + timedelta(hours=2),
        amount=-10700,
        refund=True,
        refundsPurchaseUUID1="sale0",
        payments=[
            {
                "uuid": "refund-card",
                "amount": -10700,
                "type": "IZETTLE_CARD",
                "references": {"refundsPayment": "sale0-card"},
            }
        ],
    )
    fake = FakePayPalPos(
        [
            purchase("early", START - timedelta(seconds=1)),
            *(purchase(f"sale{n}") for n in range(4)),
            refund,
            purchase("late", END),
        ],
        [
            moved("sale0-card", "PAYMENT", 10700),
            moved("sale0-card", "PAYMENT_FEE", -254),
            moved("sale0-card", "PAYMENT", 10700, END),
        ],
    ).install(monkeypatch)
    settings = write_settings(tmp_path)

    # A second read of the same day adds nothing.
    _ = load(PAYPAL_POS, settings, (START, END))
    report = load(PAYPAL_POS, settings, (START, END))

    assert (report["purchases_rows"], report["transactions_rows"]) == (5, 2)
    assert rows(
        tmp_path, "select count(*), sum(amount) from raw_paypal_pos.purchases"
    ) == [(5, 3 * 10700)]
    assert rows(
        tmp_path,
        "select refunds_purchase_uuid1, references__refunds_payment"
        " from raw_paypal_pos.purchases p join raw_paypal_pos.purchases__payments m"
        " on m._dlt_parent_id = p._dlt_id where refund",
    ) == [("sale0", "sale0-card")]
    assert rows(
        tmp_path,
        "select originator_transaction_type, amount from raw_paypal_pos.transactions"
        " order by amount",
    ) == [("PAYMENT_FEE", -254), ("PAYMENT", 10700)]
    assert {host for method, host in fake.asked if method != "GET"} == {
        "oauth.zettle.com"
    }


def test_a_purchase_keeps_no_card_number_name_comment_or_exact_place(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = FakePayPalPos([purchase("sale")], []).install(monkeypatch)
    _ = load(PAYPAL_POS, write_settings(tmp_path), (START, END), ["purchases"])

    assert rows(
        tmp_path,
        "select gps_coordinates__latitude, gps_coordinates__longitude"
        " from raw_paypal_pos.purchases",
    ) == [(Decimal("40.76"), Decimal("-111.89"))]
    assert rows(
        tmp_path,
        "select quantity, unit_price, vat_percentage"
        " from raw_paypal_pos.purchases__products",
    ) == [(Decimal(2), 5000, Decimal(7))]
    for table in ("purchases", "purchases__products", "purchases__payments"):
        loaded = str(rows(tmp_path, f"select * from raw_paypal_pos.{table}"))
        assert "Ada" not in loaded
        assert "1111" not in loaded
