"""Square reads orders, payments and refunds by change time in every location,
and its locations and items in full."""

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

import requests

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.square.source import SQUARE
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.source_environment import SQUARE_TOKEN, write_settings

START = datetime(2026, 12, 5, 7, tzinfo=UTC)
END = START + timedelta(days=1)
Record = dict[str, object]


def usd(amount: int) -> Record:
    return {"amount": amount, "currency": "USD"}


def order(key: str, when: datetime = START, **changes: object) -> Record:
    return {
        "id": key,
        "location_id": "shop",
        "state": "COMPLETED",
        "created_at": "2026-12-01T10:00:00.000Z",
        "updated_at": when.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "total_money": usd(10700),
        "net_amounts": {"total_money": usd(10700)},
        "ticket_name": "Ada Example",
        "line_items": [
            {
                "uid": "line",
                "name": "Print",
                "quantity": "2",
                "base_price_money": usd(5000),
                "note": "Call Ada",
            }
        ],
        **changes,
    }


def payment(key: str, when: datetime = START, **changes: object) -> Record:
    return {
        "id": key,
        "order_id": "o1",
        "location_id": "shop",
        "status": "COMPLETED",
        "created_at": "2026-12-01T10:00:00.000Z",
        "updated_at": when.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "total_money": usd(10700),
        "buyer_email_address": "ada@example.com",
        "card_details": {"card": {"last_4": "1111"}},
        "processing_fee": [{"type": "INITIAL", "amount_money": usd(288)}],
        **changes,
    }


class FakeSquare:
    """Square's lists, two records a page, with a cursor while more follow."""

    def __init__(self, **lists: list[Record]) -> None:
        self.lists: dict[str, list[Record]] = {
            "locations": [{"id": "shop"}, {"id": "fair", "status": "INACTIVE"}],
            **lists,
        }
        self.asked: list[tuple[str | None, str]] = []

    def install(self, adapter: ThrottledAdapter) -> "FakeSquare":
        _ = adapter("connect.squareup.com", self.answer)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        path = urlsplit(request.url or "")
        self.asked.append((request.method, path.path))
        assert request.headers["Authorization"] == f"Bearer {SQUARE_TOKEN}"
        query = {name: values[0] for name, values in parse_qs(path.query).items()}
        if path.path == "/v2/orders/search":
            body = cast(
                dict[str, str], json.loads(cast(bytes, request.body), object_hook=flat)
            )
            found = self._changed(
                "orders",
                lambda record: str(record["location_id"]) in body["location_ids"],
                body["start_at"],
                body["end_at"],
            )
            return self._page("orders", found, body.get("cursor"))
        name = path.path.rsplit("/", 1)[-1]
        if name in {"payments", "refunds"}:
            # Square stops at a year unless told, and at the main location.
            assert query["begin_time"] < "2010"
            found = self._changed(
                name,
                lambda record: (
                    name == "refunds"
                    or record["location_id"] == query.get("location_id", "shop")
                ),
                query["updated_at_begin_time"],
                query["updated_at_end_time"],
            )
            return self._page(name, found, query.get("cursor"))
        if name == "locations":
            return json.dumps({name: self.lists[name]})
        return self._page("objects", self.lists.get("objects", []), query.get("cursor"))

    def _changed(
        self, name: str, wanted: Callable[[Record], bool], start: str, end: str
    ) -> list[Record]:
        low, high = datetime.fromisoformat(start), datetime.fromisoformat(end)
        return [
            record
            for record in self.lists.get(name, [])
            if wanted(record)
            and low <= datetime.fromisoformat(str(record["updated_at"])) < high
        ]

    def _page(self, name: str, records: list[Record], cursor: str | None) -> str:
        first = int(cursor or 0)
        # Square leaves an empty list out.
        page: Record = {name: records[first : first + 2]} if records else {}
        if first + 2 < len(records):
            page["cursor"] = str(first + 2)
        return json.dumps(page)


def flat(found: Record) -> Record:
    """A request body's innermost settings beside its own."""
    return {
        name: value
        for key, held in found.items()
        for name, value in (
            cast(Record, held).items() if isinstance(held, dict) else [(key, held)]
        )
    }


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "square", sql)


def test_a_window_reads_what_changed_in_every_location(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    fake = FakeSquare(
        orders=[
            order("before", START - timedelta(seconds=1)),
            *(order(f"o{n}") for n in range(3)),
            order("at-the-fair", location_id="fair"),
            order("after", END),
        ],
        payments=[
            *(payment(f"p{n}") for n in range(3)),
            payment("at-the-fair", location_id="fair"),
            payment("after", END),
        ],
        refunds=[{**payment("r1"), "payment_id": "p1", "amount_money": usd(5350)}],
        objects=[
            {
                "id": f"item{n}",
                "item_data": {
                    "name": "Print",
                    "variations": [
                        {"id": f"v{n}", "item_variation_data": {"sku": f"P-{n}"}}
                    ],
                },
            }
            for n in range(3)
        ],
    ).install(throttled_adapter)
    settings = write_settings(tmp_path)

    report = load(SQUARE, settings, (START, END))

    counts = {name: value for name, value in report.items() if name.endswith("_rows")}
    assert counts == {
        "items_rows": 3,
        "locations_rows": 2,
        "orders_rows": 4,
        "payments_rows": 4,
        "refunds_rows": 1,
    }
    assert rows(
        tmp_path,
        "select sum(amount_money__amount) from raw_square.payments__processing_fee",
    ) == [(4 * 288,)]
    assert rows(
        tmp_path,
        "select quantity, base_price_money__amount"
        " from raw_square.orders__line_items limit 1",
    ) == [(Decimal(2), 5000)]
    for table in ("orders", "orders__line_items", "payments"):
        loaded = str(rows(tmp_path, f"select * from raw_square.{table}")).lower()
        assert "ada" not in loaded
        assert "1111" not in loaded
    # The only POST is the search, which changes nothing.
    assert {path for method, path in fake.asked if method != "GET"} == {
        "/v2/orders/search"
    }

    # An order that changes later is replaced, with its lines.
    fake.lists["orders"][1] |= {"state": "CANCELED", "updated_at": END.isoformat()}
    later = (END, END + timedelta(days=1))
    _ = load(SQUARE, settings, later, ["orders"])
    assert rows(
        tmp_path,
        "select count(*), count(*) filter (where state = 'CANCELED')"
        " from raw_square.orders",
    ) == [(5, 1)]
    assert rows(tmp_path, "select count(*) from raw_square.orders__line_items") == [
        (5,)
    ]


def test_a_return_names_the_order_that_sold_each_item(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    given_back = {
        "source_order_id": "o1",
        "return_line_items": [
            {"uid": "back", "source_line_item_uid": "line", "quantity": "1"}
        ],
    }
    _ = FakeSquare(
        orders=[
            order(
                "return",
                line_items=None,
                returns=[given_back],
                net_amounts={"total_money": usd(-5350)},
            )
        ]
    ).install(throttled_adapter)

    _ = load(SQUARE, write_settings(tmp_path), (START, END), ["orders"])

    assert rows(
        tmp_path,
        "select source_order_id, source_line_item_uid, quantity"
        " from raw_square.orders__return_line_items",
    ) == [("o1", "line", Decimal(1))]
    assert rows(
        tmp_path, "select net_amounts__total_money__amount from raw_square.orders"
    ) == [(-5350,)]


def test_an_answer_without_its_list_is_an_empty_one(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    _ = FakeSquare().install(throttled_adapter)
    report = load(SQUARE, write_settings(tmp_path), (START, END))
    assert (report["orders_rows"], report["items_rows"]) == (0, 0)
