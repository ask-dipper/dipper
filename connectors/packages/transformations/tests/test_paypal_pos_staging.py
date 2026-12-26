"""PayPal POS purchases, payments and account transactions come through staging
renamed, keyed, and in whole currency units."""

from decimal import Decimal
from pathlib import Path

import pytest

from tests.model_build import Staging, raw_tables, rows, utc

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt("source:paypal_pos+")
ROWS = """
insert into raw_paypal_pos.purchases by name
select * from (values
    ('sale', 'root1', 10700, false, null),
    ('refund', 'root2', -10700, true, 'sale')
) as p(purchase_uuid1, _dlt_id, amount, refund, refunds_purchase_uuid1);
update raw_paypal_pos.purchases set currency = 'USD', vat_amount = 700,
    timestamp = timestamptz '2026-12-05 02:00:00-05:00';
-- One item sold twice: only its position tells the lines apart.
insert into raw_paypal_pos.purchases__products by name
select 'root1' as _dlt_parent_id, n as _dlt_list_idx, 'Print' as name,
    1.5 as quantity, 5000 as unit_price
from range(2) as line(n);
insert into raw_paypal_pos.purchases__discounts by name
select 'root1' as _dlt_parent_id, 0 as _dlt_list_idx, 'Market' as name,
    1000 as value;
insert into raw_paypal_pos.purchases__payments by name
select * from (values
    ('card', 'root1', 10700, null),
    ('back', 'root2', -10700, 'card')
) as p(uuid, _dlt_parent_id, amount, references__refunds_payment);
insert into raw_paypal_pos.transactions by name
select * from (values
    ('card', 'PAYMENT', 10700),
    ('card', 'PAYMENT_FEE', -254)
) as t(originating_transaction_uuid, originator_transaction_type, amount);
update raw_paypal_pos.transactions
    set timestamp = timestamptz '2026-12-05 09:00:00+00';
"""


def test_paypal_pos_stages_every_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "paypal_pos.duckdb"
    _ = Staging(("paypal_pos",), "paypal_pos", raw_tables("paypal_pos") + ROWS).build(
        monkeypatch, database
    )

    def staged(model: str, columns: str) -> list[tuple[object, ...]]:
        return rows(
            database,
            f"select {columns} from paypal_pos_staging.stg_paypal_pos__{model}"
            " order by all",
        )

    assert staged(
        "purchases",
        "purchase_id, refunded_purchase_id, total_price_amount, created_at",
    ) == [
        ("refund", "sale", Decimal("-107"), utc(2026, 12, 5, 7)),
        ("sale", None, Decimal("107"), utc(2026, 12, 5, 7)),
    ]
    assert staged(
        "purchase_lines",
        "purchase_id, line_index, purchase_line_quantity, unit_price_amount",
    ) == [
        ("sale", 0, Decimal("1.5"), Decimal(50)),
        ("sale", 1, Decimal("1.5"), Decimal(50)),
    ]
    assert staged("discount_applications", "discount_title, discount_amount") == [
        ("Market", Decimal(10))
    ]
    assert staged("payments", "payment_id, refunded_payment_id, payment_amount") == [
        ("back", "card", Decimal(-107)),
        ("card", None, Decimal(107)),
    ]
    assert staged(
        "transactions",
        "originating_id, transaction_type, transaction_amount, currency_code",
    ) == [
        ("card", "PAYMENT", Decimal(107), "USD"),
        ("card", "PAYMENT_FEE", Decimal("-2.54"), "USD"),
    ]
