"""Square orders, returns, payments, refunds and items come through staging
renamed, keyed, and in whole currency units."""

from decimal import Decimal
from pathlib import Path

import pytest

from tests.model_build import Staging, raw_tables, rows

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt("source:square+")
ROWS = """
insert into raw_square.locations by name select 'shop' as id, 'Shop' as name;
insert into raw_square.orders by name
select * from (values
    ('sale', 'root1', 'USD', 10700, 10700),
    ('return', 'root2', 'USD', 0, -5350),
    ('yen', 'root3', 'JPY', 1200, 1200)
) as o(id, _dlt_id, total_money__currency, total_money__amount,
    net_amounts__total_money__amount);
insert into raw_square.orders__line_items by name
select 'line' as uid, 'root1' as _dlt_parent_id, 2 as quantity,
    'v1' as catalog_object_id, 5000 as base_price_money__amount;
insert into raw_square.orders__return_line_items by name
select 'back' as uid, 'root2' as _dlt_parent_id, 0 as _dlt_list_idx, 1 as quantity,
    'sale' as source_order_id, 5350 as total_money__amount;
insert into raw_square.payments by name
select 'p1' as id, 'rootP' as _dlt_id, 'sale' as order_id,
    'USD' as total_money__currency, 10700 as total_money__amount;
insert into raw_square.payments__processing_fee by name
select 'fee1' as _dlt_id, 'rootP' as _dlt_parent_id,
    'USD' as amount_money__currency, 288 as amount_money__amount;
insert into raw_square.refunds by name
select 'r1' as id, 'rootR' as _dlt_id, 'p1' as payment_id,
    'USD' as amount_money__currency, 5350 as amount_money__amount;
insert into raw_square.refunds__processing_fee by name
select 'fee2' as _dlt_id, 'rootR' as _dlt_parent_id,
    'USD' as amount_money__currency, -144 as amount_money__amount;
insert into raw_square.items by name
select 'i1' as id, 'rootI' as _dlt_id, 'Print' as item_data__name;
insert into raw_square.items__variations by name
select 'v1' as id, 'rootI' as _dlt_parent_id, 'P-1' as item_variation_data__sku,
    'USD' as item_variation_data__price_money__currency,
    5000 as item_variation_data__price_money__amount;
"""


def test_square_stages_every_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "square.duckdb"
    _ = Staging(("square",), "square", raw_tables("square") + ROWS).build(
        monkeypatch, database
    )

    def staged(model: str, columns: str) -> list[tuple[object, ...]]:
        return rows(
            database,
            f"select {columns} from square_staging.stg_square__{model} order by all",
        )

    assert staged("locations", "location_id, location_name") == [("shop", "Shop")]
    # The yen has no cents.
    assert staged("orders", "order_id, total_price_amount, net_total_amount") == [
        ("return", Decimal(0), Decimal("-53.5")),
        ("sale", Decimal(107), Decimal(107)),
        ("yen", Decimal(1200), Decimal(1200)),
    ]
    assert staged("order_lines", "order_id, variant_id, unit_price_amount") == [
        ("sale", "v1", Decimal(50))
    ]
    assert staged("return_lines", "order_id, sold_order_id, total_amount") == [
        ("return", "sale", Decimal("53.5"))
    ]
    assert staged("payments", "payment_id, order_id, total_amount") == [
        ("p1", "sale", Decimal(107))
    ]
    assert staged("refunds", "payment_id, total_refunded_amount") == [
        ("p1", Decimal("53.5"))
    ]
    assert staged("processing_fees", "payment_id, refund_id, fee_amount") == [
        ("p1", "r1", Decimal("-1.44")),
        ("p1", None, Decimal("2.88")),
    ]
    assert staged("products", "product_id, title") == [("i1", "Print")]
    assert staged("variants", "product_id, variant_id, sku, price_amount") == [
        ("i1", "v1", "P-1", Decimal(50))
    ]
