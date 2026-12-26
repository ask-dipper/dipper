"""Squarespace reads orders and transactions by change time and the rest in
full, with the personal details the Shopify sources load."""

import json
import time
from decimal import Decimal
from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.http import MINUTE_BACKOFF
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.squarespace.paging import PAGED_STATES, UNPAGED_STATES
from analytics_ingestion.squarespace.source import SQUARESPACE, USER_AGENT
from tests.conftest import ThrottledAdapter
from tests.source_environment import SQUARESPACE_KEY, write_settings
from tests.squarespace_fakes import (
    CONTACTS,
    END,
    HOST,
    ORDERS,
    START,
    FakeSquarespace,
    Record,
    rows,
)

IMAGES = "https://images.squarespace-cdn.com/content/v1/site"


def money(value: object) -> Record:
    return {"currency": "USD", "value": value}


def order(
    key: str, modified: str = "2026-11-18T10:00:00.000Z", **changes: object
) -> Record:
    address = {
        "firstName": "Ada",
        "lastName": "Example",
        "address1": "1 Fixture Street",
        "address2": "Unit 2",
        "phone": "555-0100",
        "city": "Springfield",
        "countryCode": "US",
    }
    return {
        "id": key,
        "orderNumber": "1001",
        "createdOn": "2026-11-17T10:00:00.000Z",
        "modifiedOn": modified,
        "testmode": False,
        "customerEmail": "buyer@example.com",
        "paymentState": "PAID",
        "billingAddress": address,
        "shippingAddress": address,
        "formSubmission": [{"label": "Birthday", "value": "January 1"}],
        "internalNotes": [{"content": "Called the customer"}],
        "grandTotal": money("35.10"),
        "lineItems": [
            {
                "id": f"{key}-line",
                "quantity": 2,
                "unitPricePaid": money(17.55),
                "variantOptions": [{"optionName": "Size", "value": "M"}],
                "customizations": [{"label": "Name", "value": "Ada"}],
            }
        ],
        **changes,
    }


def transaction(key: str, **changes: object) -> Record:
    return {
        "id": key,
        "salesOrderId": "o1",
        "createdOn": "2026-11-17T10:00:00.000Z",
        "modifiedOn": "2026-11-18T10:00:00.000Z",
        "total": money("35.10"),
        "payments": [
            {
                "id": "p1",
                "amount": money("30.10"),
                "refunds": [{"id": "r1", "amount": money("5.00")}],
                "processingFees": [
                    {
                        "id": "f1",
                        "amount": money("1.02"),
                        "exchangeRate": "0.91",
                        "amountGatewayCurrency": {"currency": "EUR", "value": "0.93"},
                    }
                ],
            },
            {
                "id": "p2",
                "amount": money("5.00"),
                "refunds": [{"id": "r2", "amount": money("2.50")}],
                "processingFees": None,
            },
        ],
        "salesLineItems": [{"id": "s1", "total": money("35.10")}],
        **changes,
    }


def test_orders_load_again_once_a_refused_value_is_right(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    settings = write_settings(tmp_path)
    wrong = order("o1", lineItems=[{"id": "l1", "quantity": "2.5"}])
    _ = FakeSquarespace(result=[wrong]).install(throttled_adapter)
    with pytest.raises(PipelineStepFailed, match="quantity__v_text"):
        _ = load(SQUARESPACE, settings, (START, END), ["orders"])

    _ = FakeSquarespace(result=[order("o1")]).install(throttled_adapter)
    _ = load(SQUARESPACE, settings, (START, END), ["orders"])

    sql = "select quantity from raw_squarespace.orders__line_items"
    assert rows(tmp_path, sql) == [(2,)]


def test_a_window_reads_every_page_of_orders_changed_in_it_in_any_payment_state(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeSquarespace(
        result=[
            order("before", "2026-11-18T06:59:58.000Z"),
            order("first", "2026-11-18T07:00:00.000Z"),
            order("o2"),
            order("last", "2026-11-19T06:59:59.999Z"),
            order("after", "2026-11-19T07:00:00.000Z"),
        ]
    ).install(throttled_adapter)

    report = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["orders"])

    assert report["orders_rows"] == 3
    assert rows(tmp_path, "select id from raw_squarespace.orders order by id") == [
        ("first",),
        ("last",),
        ("o2",),
    ]
    window = {
        "modifiedAfter": "2026-11-18T06:59:59.0Z",
        "modifiedBefore": "2026-11-19T07:00:00.0Z",
    }
    assert api.asked == [
        (ORDERS, {**window, "paymentStates": ",".join(PAGED_STATES)}),
        (ORDERS, {"cursor": "2"}),
        (ORDERS, {**window, "paymentStates": ",".join(UNPAGED_STATES)}),
    ]
    assert {request.headers["Authorization"] for request in api.requests} == {
        f"Bearer {SQUARESPACE_KEY}"
    }
    assert {request.headers["User-Agent"] for request in api.requests} == {USER_AGENT}


def test_an_order_keeps_exact_money_addresses_notes_and_checkout_answers(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    _ = FakeSquarespace(result=[order("o1")]).install(throttled_adapter)

    _ = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["orders"])

    assert rows(
        tmp_path,
        "select grand_total__value, grand_total__currency, shipping_address__city"
        " from raw_squarespace.orders",
    ) == [(Decimal("35.10"), "USD", "Springfield")]
    [(quantity, price, options)] = rows(
        tmp_path,
        "select quantity, unit_price_paid__value, variant_options"
        " from raw_squarespace.orders__line_items",
    )
    assert (quantity, price) == (2, Decimal("17.55"))
    assert json.loads(str(options)) == [{"optionName": "Size", "value": "M"}]
    for address in ("billing_address", "shipping_address"):
        fields = ("first_name", "last_name", "address1", "address2", "phone")
        columns = ", ".join(f"{address}__{field}" for field in fields)
        assert rows(tmp_path, f"select {columns} from raw_squarespace.orders") == [
            ("Ada", "Example", "1 Fixture Street", "Unit 2", "555-0100")
        ]
    assert rows(
        tmp_path, "select label, value from raw_squarespace.orders__form_submission"
    ) == [("Birthday", "January 1")]
    assert rows(
        tmp_path, "select content from raw_squarespace.orders__internal_notes"
    ) == [("Called the customer",)]


def test_an_order_read_again_keeps_one_row_and_its_current_lines(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    env = write_settings(tmp_path)
    _ = FakeSquarespace(result=[order("o1")]).install(throttled_adapter)
    _ = load(SQUARESPACE, env, (START, END), ["orders"])
    changed = order("o1", paymentState="REFUNDED", lineItems=[{"id": "new"}])
    _ = FakeSquarespace(result=[changed]).install(throttled_adapter)
    _ = load(SQUARESPACE, env, (START, END), ["orders"])

    assert rows(
        tmp_path,
        "select o.id, o.payment_state, l.id from raw_squarespace.orders o"
        " join raw_squarespace.orders__line_items l on l._dlt_parent_id = o._dlt_id",
    ) == [("o1", "REFUNDED", "new")]


def test_refunds_and_fees_load_under_their_payment(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    donation = transaction("d1", salesOrderId=None, payments=None, salesLineItems=[])
    _ = FakeSquarespace(documents=[transaction("t1"), donation]).install(
        throttled_adapter
    )

    _ = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["transactions"])

    refunds = "select payment_id, id, amount__value"
    assert rows(
        tmp_path, f"{refunds} from raw_squarespace.transactions__refunds order by id"
    ) == [("p1", "r1", Decimal("5.00")), ("p2", "r2", Decimal("2.50"))]
    assert rows(
        tmp_path,
        "select payment_id, id, amount__value, exchange_rate,"
        " amount_gateway_currency__currency"
        " from raw_squarespace.transactions__processing_fees",
    ) == [("p1", "f1", Decimal("1.02"), Decimal("0.91"), "EUR")]
    assert rows(
        tmp_path,
        "select id, sales_order_id from raw_squarespace.transactions order by 1",
    ) == [("d1", None), ("t1", "o1")]


@pytest.mark.parametrize(
    "payments",
    [
        {"id": "p1"},
        ["p1"],
        [{"id": "p1", "refunds": {"id": "r1"}}],
        [{"id": "p1", "processingFees": ["f1"]}],
        [{"id": None, "refunds": [{"id": "r1"}]}],
    ],
)
def test_malformed_payments_fail_instead_of_dropping_refunds_and_fees(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, payments: object
) -> None:
    _ = FakeSquarespace(documents=[transaction("t1", payments=payments)]).install(
        throttled_adapter
    )

    with pytest.raises(PipelineStepFailed, match="1.0/commerce/transactions returned"):
        _ = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["transactions"])


def test_snapshots_are_read_in_full_and_drop_what_squarespace_no_longer_has(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("analytics_ingestion.squarespace.source.PAGE_SIZE", 2)
    dates: Record = {
        "createdOn": "2025-01-01T00:00:00Z",
        "modifiedOn": "2025-01-01T00:00:00Z",
    }
    products: list[Record] = [
        {
            **dates,
            "id": "mug",
            "type": "PHYSICAL",
            "tags": ["new"],
            "variants": [
                {
                    "id": "mug-red",
                    "attributes": {"Color": "Red"},
                    "pricing": {"basePrice": money("12.00"), "onSale": False},
                    "stock": {"quantity": 4, "unlimited": False},
                    "image": {"id": "photo-2", "url": f"{IMAGES}/red.png"},
                }
            ],
            "images": [
                {
                    "id": "photo-1",
                    "orderIndex": 0,
                    "url": f"{IMAGES}/mug.png",
                    "altText": "A mug",
                    "originalSize": {"width": 2000, "height": 2000},
                    "availableFormats": ["100w", "original"],
                },
                {"id": "photo-2", "orderIndex": 1, "url": f"{IMAGES}/red.png"},
            ],
        },
        {
            **dates,
            "id": "guide",
            "type": "DIGITAL",
            "pricing": {"basePrice": money("9.99")},
        },
        {**dates, "id": "gone", "type": "GIFT_CARD", "variants": []},
    ]
    contacts: list[Record] = [
        {
            "id": f"c{number}",
            "primaryEmail": {
                "email": "buyer@example.com",
                "acceptsMarketing": {"acceptsMarketing": True},
            },
            "defaultShippingAddress": {
                "id": f"a{number}",
                "address": {"line1": "1 Fixture Street", "phoneNumber": "555-0100"},
            },
        }
        for number in range(3)
    ]
    discounts: list[Record] = [
        {
            "id": f"d{number}",
            "trigger": {"type": "CODE", "promoCode": "SAVE"},
            "template": {"type": "PERCENTAGE", "percentage": 12.5},
        }
        for number in range(3)
    ]
    env = write_settings(tmp_path)
    tables = ["products", "contacts", "discounts"]
    api = FakeSquarespace(
        products=products, contacts=contacts, discounts=discounts
    ).install(throttled_adapter)

    report = load(SQUARESPACE, env, (START, END), tables)

    assert {name: report[f"{name}_rows"] for name in tables} == dict.fromkeys(tables, 3)
    assert [query for path, query in api.asked if path == CONTACTS] == [
        {"pageSize": "2"},
        {"pageSize": "2", "cursor": "2"},
    ]
    assert rows(
        tmp_path,
        "select p.id, v.id, v.pricing__base_price__value, v.stock__quantity"
        " from raw_squarespace.products p"
        " join raw_squarespace.products__variants v on v._dlt_parent_id = p._dlt_id",
    ) == [("mug", "mug-red", Decimal("12.00"), 4)]
    assert rows(
        tmp_path,
        "select p.id, i.id, i.order_index, i.url, i.alt_text, v.id"
        " from raw_squarespace.products p"
        " join raw_squarespace.products__images i on i._dlt_parent_id = p._dlt_id"
        " left join raw_squarespace.products__variants v on v.image__id = i.id"
        " order by i.order_index",
    ) == [
        ("mug", "photo-1", 0, f"{IMAGES}/mug.png", "A mug", None),
        ("mug", "photo-2", 1, f"{IMAGES}/red.png", None, "mug-red"),
    ]
    assert rows(
        tmp_path,
        "select distinct default_shipping_address__address__line1,"
        " default_shipping_address__address__phone_number"
        " from raw_squarespace.contacts",
    ) == [("1 Fixture Street", "555-0100")]
    assert rows(
        tmp_path,
        "select distinct trigger__promo_code, template__percentage"
        " from raw_squarespace.discounts",
    ) == [("SAVE", Decimal("12.5"))]

    _ = FakeSquarespace(products=products[:2]).install(throttled_adapter)
    _ = load(SQUARESPACE, env, (START, END), ["products"])
    assert rows(tmp_path, "select id from raw_squarespace.products order by id") == [
        ("guide",),
        ("mug",),
    ]


def test_retries_outlast_the_minute_a_rate_limited_key_waits(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    waits: list[float] = []
    real_sleep = time.sleep

    def sleep(seconds: float) -> None:
        # dlt's own polling sleeps for less than a retry waits.
        if seconds < MINUTE_BACKOFF:
            real_sleep(seconds)
        else:
            waits.append(seconds)

    monkeypatch.setattr(time, "sleep", sleep)
    api = FakeSquarespace(result=[order("o1")])
    _ = throttled_adapter(HOST, api.answer, [429] * 4)

    report = load(SQUARESPACE, write_settings(tmp_path), (START, END), ["orders"])

    assert report["orders_rows"] == 1
    assert sum(waits) > 60
