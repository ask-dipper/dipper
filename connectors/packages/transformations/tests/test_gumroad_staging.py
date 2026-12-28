"""Gumroad products, sales, payouts and subscribers come through staging with
uppercased ISO currencies, minor-unit money conversion (including zero-decimal
JPY/KRW and three-decimal KWD) and UTC timestamps."""

from decimal import Decimal
from pathlib import Path

import pytest

from tests.model_build import Staging, raw_tables, rows, utc

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt("source:gumroad+")

ROWS = """
insert into raw_gumroad.products by name
select * from (values
    ('p_usd', 'UI Kit', 'usd', 1500, 18000, timestamptz '2026-12-05 02:00:00-05:00'),
    ('p_jpy', 'JP Book', 'jpy', 1441, 1000, null),
    ('p_krw', 'KR Guide', 'krw', 10000, 750, null)
) as p(id, name, currency, price, sales_usd_cents, release_at);

insert into raw_gumroad.sales by name
select * from (values
    (
        's_usd',
        'p_usd',
        'usd',
        1500,
        150,
        120,
        200,
        'kwd',
        450,
        15.00,
        'krw',
        21000,
        1500,
        1000,
        500,
        timestamptz '2026-12-05 02:00:00-05:00'
    ),
    (
        's_jpy',
        'p_jpy',
        'jpy',
        1441,
        144,
        0,
        null,
        null,
        null,
        1441.00,
        null,
        null,
        null,
        null,
        null,
        timestamptz '2026-12-05 09:00:00+00:00'
    )
) as s(
    id,
    product_id,
    currency,
    price,
    gumroad_fee,
    tax_cents,
    tip_cents,
    processor_fee_currency,
    processor_fee_cents,
    amount_refundable_in_currency,
    buyer_presentment__currency,
    buyer_presentment__price_cents,
    buyer_presentment__tip_cents,
    buyer_presentment__seller_tax_cents,
    buyer_presentment__gumroad_tax_cents,
    created_at
);

insert into raw_gumroad.payouts by name
select * from (values
    (
        'pay_1',
        'usd',
        150.25,
        'completed',
        'stripe',
        timestamptz '2026-12-05 02:00:00-05:00',
        timestamptz '2026-12-06 04:00:00-05:00'
    )
) as pay(id, currency, amount, status, payment_processor, created_at, processed_at);

insert into raw_gumroad.subscribers by name
select * from (values
    (
        'sub_1',
        'p_usd',
        'alive',
        'monthly',
        timestamptz '2026-12-05 02:00:00-05:00'
    )
) as sub(id, product_id, status, recurrence, created_at);
"""


def test_gumroad_stages_every_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "gumroad.duckdb"
    _ = Staging(("gumroad",), "gumroad", raw_tables("gumroad") + ROWS).build(
        monkeypatch, database
    )

    def staged(model: str, columns: str) -> list[tuple[object, ...]]:
        return rows(
            database,
            f"select {columns} from gumroad_staging.stg_gumroad__{model} order by all",
        )

    assert staged(
        "products",
        "product_id, currency_code, price_amount, total_sales_usd_amount, release_at",
    ) == [
        ("p_jpy", "JPY", Decimal("1441"), Decimal("10"), None),
        ("p_krw", "KRW", Decimal("10000"), Decimal("7.5"), None),
        ("p_usd", "USD", Decimal("15"), Decimal("180"), utc(2026, 12, 5, 7)),
    ]
    assert staged(
        "sales",
        "sale_id, currency_code, price_amount, gumroad_fee_amount, "
        "tip_usd_amount, processor_fee_currency_code, processor_fee_amount, "
        "refundable_amount, buyer_currency_code, buyer_price_amount, "
        "buyer_tip_amount, buyer_seller_tax_amount, buyer_gumroad_tax_amount, "
        "created_at",
    ) == [
        (
            "s_jpy",
            "JPY",
            Decimal("1441"),
            Decimal("144"),
            None,
            None,
            None,
            Decimal("1441"),
            None,
            None,
            None,
            None,
            None,
            utc(2026, 12, 5, 9),
        ),
        (
            "s_usd",
            "USD",
            Decimal("15"),
            Decimal("1.5"),
            Decimal("2"),
            "KWD",
            Decimal("0.45"),
            Decimal("15"),
            "KRW",
            Decimal("21000"),
            Decimal("1500"),
            Decimal("1000"),
            Decimal("500"),
            utc(2026, 12, 5, 7),
        ),
    ]
    assert staged(
        "payouts",
        "payout_id, currency_code, payout_amount, payout_status, "
        "created_at, processed_at",
    ) == [
        (
            "pay_1",
            "USD",
            Decimal("150.25"),
            "completed",
            utc(2026, 12, 5, 7),
            utc(2026, 12, 6, 9),
        )
    ]
    assert staged(
        "subscribers", "subscriber_id, product_id, subscription_status, created_at"
    ) == [("sub_1", "p_usd", "alive", utc(2026, 12, 5, 7))]
