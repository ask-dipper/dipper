"""Squarespace orders, payments, catalog, contacts and discounts come through
staging renamed, typed and keyed, each nested row under its parent."""

from decimal import Decimal
from pathlib import Path
from typing import cast

import pytest
import yaml

from tests.model_build import Staging, rows, utc

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt("source:squarespace+")
SOURCES = (
    Path(__file__).parents[1]
    / "dbt/models/staging/squarespace/_squarespace__sources.yml"
)
ROWS = """
insert into raw_squarespace.orders by name
select * from (values
    ('o1', 'root1', 'REFUNDED', false, 35.10, 5.00),
    ('o2', 'root2', 'FAILED', true, 12.00, null)
) as o(id, _dlt_id, payment_state, testmode, grand_total__value,
    refunded_total__value);
update raw_squarespace.orders set grand_total__currency = 'USD',
    customer_email = 'buyer@example.com',
    created_on = timestamptz '2026-11-18 02:00:00-05:00',
    modified_on = timestamptz '2026-11-18 10:00:00+00',
    price_tax_interpretation = 'EXCLUSIVE',
    shipping_address__address1 = '1 Fixture Street';
insert into raw_squarespace.orders__form_submission by name
select 'root1' as _dlt_parent_id, 0 as _dlt_list_idx, 'Gift?' as label,
    'Yes' as value;
insert into raw_squarespace.orders__internal_notes by name
select 'root1' as _dlt_parent_id, n as _dlt_list_idx, 'Note ' || n as content
from range(2) as note(n);
insert into raw_squarespace.orders__line_items by name
select 'l1' as id, 'root1' as _dlt_parent_id, 'mug-red' as variant_id,
    2 as quantity, 17.55 as unit_price_paid__value,
    cast('[{"optionName": "Color", "value": "Red"}]' as json) as variant_options;
-- One code used twice: only its position tells the rows apart.
insert into raw_squarespace.orders__discount_lines by name
select 'root1' as _dlt_parent_id, n as _dlt_list_idx, 'SAVE' as promo_code,
    1.25 as amount__value
from range(2) as line(n);
insert into raw_squarespace.orders__shipping_lines by name
select 'root1' as _dlt_parent_id, 0 as _dlt_list_idx, 'Ground' as method,
    4.50 as amount__value;
insert into raw_squarespace.orders__fulfillments by name
select 'root1' as _dlt_parent_id, 0 as _dlt_list_idx, 'UPS' as carrier_name,
    timestamptz '2026-11-19 10:00:00+00' as ship_date;
insert into raw_squarespace.transactions by name
select * from (values
    ('t1', 'rootT', 'o1', 35.10),
    ('donation', 'rootD', null, 20.00)
) as t(id, _dlt_id, sales_order_id, total__value);
update raw_squarespace.transactions set total__currency = 'USD';
insert into raw_squarespace.transactions__payments by name
select 'p1' as id, 'rootT' as _dlt_parent_id, 'USD' as amount__currency,
    35.10 as amount__value;
insert into raw_squarespace.transactions__refunds by name
select 'r1' as id, 'p1' as payment_id, 'rootT' as _dlt_parent_id,
    'USD' as amount__currency, 5.00 as amount__value,
    timestamptz '2026-11-20 10:00:00+00' as refunded_on;
insert into raw_squarespace.transactions__processing_fees by name
select 'f1' as id, 'p1' as payment_id, 'rootT' as _dlt_parent_id,
    'USD' as amount__currency, 1.02 as amount__value,
    'EUR' as amount_gateway_currency__currency,
    0.93 as amount_gateway_currency__value;
insert into raw_squarespace.transactions__sales_line_items by name
select 's1' as id, 'rootT' as _dlt_parent_id, 35.10 as total_sales__value;
insert into raw_squarespace.products by name
select 'mug' as id, 'rootM' as _dlt_id, 'PHYSICAL' as type;
insert into raw_squarespace.products__variants by name
select 'mug-red' as id, 'rootM' as _dlt_parent_id, 12.00 as pricing__base_price__value,
    4 as stock__quantity, cast('{"Color": "Red"}' as json) as attributes;
insert into raw_squarespace.inventory by name
select 'mug-red' as variant_id, 4 as quantity, false as is_unlimited;
insert into raw_squarespace.contacts by name
select * from (values
    ('c1', 'buyer@example.com', 'a1', '1 Fixture Street'),
    ('c2', 'subscriber@example.com', null, null)
) as c(id, primary_email__email, default_shipping_address__id,
    default_shipping_address__address__line1);
insert into raw_squarespace.discounts by name
select * from (values
    ('d1', 'PERCENTAGE', 12.5, null),
    ('d2', 'BUY_X_GET_Y_PERCENTAGE', null, 50),
    ('d3', 'FREE_SHIPPING', null, null)
) as d(id, template__type, template__percentage, template__discount_percentage);
insert into raw_squarespace.store_pages by name
select 'shop' as id, 'Shop' as title;
"""


def raw_tables() -> str:
    """Every declared raw table, empty, with the types the source declares."""
    declared = cast(
        dict[str, list[dict[str, list[dict[str, object]]]]],
        yaml.safe_load(SOURCES.read_text()),
    )
    created = ["create schema raw_squarespace;"]
    for table in declared["sources"][0]["tables"]:
        columns = ", ".join(
            f"{column['name']} {column['data_type']}"
            for column in cast(list[dict[str, object]], table["columns"])
        )
        created.append(f"create table raw_squarespace.{table['name']} ({columns});")
    return "\n".join(created)


def test_squarespace_stages_every_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "squarespace.duckdb"
    _ = Staging(("squarespace",), "squarespace", raw_tables() + ROWS).build(
        monkeypatch, database
    )

    def staged(model: str, columns: str) -> list[tuple[object, ...]]:
        return rows(
            database,
            f"select {columns} from squarespace_staging.stg_squarespace__{model}"
            " order by all",
        )

    assert staged(
        "orders", "order_id, financial_status, is_test, total_price_amount, created_at"
    ) == [
        ("o1", "REFUNDED", False, Decimal("35.10"), utc(2026, 11, 18, 7)),
        ("o2", "FAILED", True, Decimal("12.00"), utc(2026, 11, 18, 7)),
    ]
    assert staged(
        "orders",
        "distinct order_email, is_tax_included, shipping_address_address1",
    ) == [("buyer@example.com", False, "1 Fixture Street")]
    assert staged(
        "order_lines", "order_id, line_item_id, order_line_quantity, currency_code"
    ) == [("o1", "l1", 2, "USD")]
    assert staged(
        "discount_applications", "order_id, application_index, discount_code"
    ) == [("o1", 0, "SAVE"), ("o1", 1, "SAVE")]
    assert staged("shipping_lines", "order_id, price_amount") == [
        ("o1", Decimal("4.50"))
    ]
    assert staged(
        "order_custom_attributes", "order_id, attribute_key, attribute_value"
    ) == [("o1", "Gift?", "Yes")]
    assert staged("order_notes", "order_id, note_position, note") == [
        ("o1", 0, "Note 0"),
        ("o1", 1, "Note 1"),
    ]
    assert staged("fulfillments", "order_id, tracking_company, shipped_at") == [
        ("o1", "UPS", utc(2026, 11, 19, 10))
    ]
    # A donation is a transaction with no order.
    assert staged("transactions", "transaction_id, order_id, total_amount") == [
        ("donation", None, Decimal("20.00")),
        ("t1", "o1", Decimal("35.10")),
    ]
    assert staged("payments", "transaction_id, order_id, payment_amount") == [
        ("t1", "o1", Decimal("35.10"))
    ]
    assert staged("refunds", "order_id, payment_id, total_refunded_amount") == [
        ("o1", "p1", Decimal("5.00"))
    ]
    assert staged(
        "processing_fees",
        "payment_id, fee_amount, gateway_currency_code, gateway_fee_amount",
    ) == [("p1", Decimal("1.02"), "EUR", Decimal("0.93"))]
    assert staged("transaction_lines", "transaction_id, sales_amount") == [
        ("t1", Decimal("35.10"))
    ]
    assert staged("products", "product_id, product_type") == [("mug", "PHYSICAL")]
    assert staged("variants", "product_id, variant_id, available_quantity") == [
        ("mug", "mug-red", 4)
    ]
    assert staged("inventory_levels", "variant_id, available_quantity") == [
        ("mug-red", 4)
    ]
    assert staged("customers", "customer_id, email_address") == [
        ("c1", "buyer@example.com"),
        ("c2", "subscriber@example.com"),
    ]
    # Only a contact with a default shipping address has one.
    assert staged("addresses", "customer_id, address_id, address_line_1") == [
        ("c1", "a1", "1 Fixture Street")
    ]
    # A percentage off the cart or off each reward item reads the same.
    assert staged("discounts", "discount_id, discount_percentage") == [
        ("d1", Decimal("12.5")),
        ("d2", Decimal(50)),
        ("d3", None),
    ]
    assert staged("store_pages", "store_page_id, title") == [("shop", "Shop")]
