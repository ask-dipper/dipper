"""Product, customer and landing page questions people ask, answered from Acme's marts.

The marts are the ones Cube's cubes read. Acme loads from its first day to March 1, 2026, and
dbt builds the marts on it. Each test is one question and checks that the answer has a store's
shape, not exact numbers. Product queries join sales to the catalog on the variant sold, as Cube
joins sales to products, and landing pages to the catalog on the product page's handle.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

import pytest
from acme_seed.load import open_lake, seed
from dbt_build import build_models

if TYPE_CHECKING:
    from pathlib import Path

NOW = datetime(2026, 3, 1, 5, tzinfo=UTC)


@pytest.fixture(scope="module")
def lake(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("acme")
    seed(root / "lake", NOW)
    build_models(root / "lake", root / "target")
    return root / "lake"


def answer(lake: Path, sql: str) -> dict[object, Decimal]:
    """Each row's first column, mapped to its second, a number. A group with no sales has 0."""
    with open_lake(lake, read_only=True) as conn:
        return {key: Decimal(value or 0) for key, value in conn.execute(sql).fetchall()}


def test_no_product_makes_most_of_the_revenue(lake: Path) -> None:
    revenue = answer(
        lake,
        "select product_title, sum(net_revenue_amount) from lake.marts.fct_sales"
        " where line_type = 'PRODUCT' group by 1",
    )
    top = sorted(revenue.values(), reverse=True)
    assert len(top) > 100
    assert top[0] < Decimal("0.3") * sum(top)


def test_every_product_type_keeps_a_gross_margin_like_a_stores(lake: Path) -> None:
    margin = answer(
        lake,
        "select product_type, 1 - sum(cost_amount) / sum(net_sales_with_cost_amount)"
        " from lake.marts.fct_sales join lake.marts.dim_products using (shopify_variant_id)"
        " group by 1",
    )
    assert len(margin) >= 10
    assert all(Decimal("0.4") < value < Decimal("0.8") for value in margin.values())


def test_refund_rates_by_product_type_stay_low(lake: Path) -> None:
    rate = answer(
        lake,
        "select product_type, sum(refunds_amount) / sum(gross_sales_amount)"
        " from lake.marts.fct_sales join lake.marts.dim_products using (shopify_variant_id)"
        " group by 1",
    )
    assert all(Decimal("0.02") < value < Decimal("0.2") for value in rate.values())


def test_medium_sells_the_most_units_of_apparel(lake: Path) -> None:
    units = answer(
        lake,
        "select size, sum(quantity)"
        " from lake.marts.fct_sales join lake.marts.dim_products using (shopify_variant_id)"
        " where product_type = 'Apparel' and size is not null group by 1",
    )
    assert {"XS", "S", "M", "L", "XL"} <= set(units)
    assert max(units, key=lambda size: units[size]) == "M"


def test_this_years_launches_make_a_small_share_of_this_years_sales(lake: Path) -> None:
    sales = answer(
        lake,
        "select year(launched_at), sum(net_sales_amount)"
        " from lake.marts.fct_sales join lake.marts.dim_products using (shopify_variant_id)"
        " where happened_at >= '2026-01-01' group by 1",
    )
    assert 0 < sales[2026] < Decimal("0.2") * sum(sales.values())


def test_holiday_products_sell_in_the_holidays(lake: Path) -> None:
    share = answer(
        lake,
        "select month(happened_at),"
        " sum(net_sales_amount) filter (where product_type = 'Holiday') / sum(net_sales_amount)"
        " from lake.marts.fct_sales join lake.marts.dim_products using (shopify_variant_id)"
        " where year(happened_at) = 2025 group by 1",
    )
    assert min(share[11], share[12]) > 3 * max(share[6], share[7], share[8])


def test_discounts_run_deepest_in_the_holidays(lake: Path) -> None:
    rate = answer(
        lake,
        "select month(happened_at), sum(discounts_amount) / sum(gross_sales_amount)"
        " from lake.marts.fct_sales"
        " where line_type = 'PRODUCT' and year(happened_at) = 2025 group by 1",
    )
    assert rate[12] > 2 * rate[7]


def test_a_few_sales_have_no_recorded_cost(lake: Path) -> None:
    share = answer(
        lake,
        "select 1, 1 - sum(net_sales_with_cost_amount) / sum(net_sales_amount)"
        " from lake.marts.fct_sales where line_type = 'PRODUCT'",
    )
    assert Decimal("0.01") < share[1] < Decimal("0.15")


def test_some_products_sell_less_than_a_year_ago(lake: Path) -> None:
    change = answer(
        lake,
        "select shopify_product_id,"
        " sum(quantity) filter (where year(happened_at) = 2026)"
        " - sum(quantity) filter (where happened_at < '2025-03-01')"
        " from lake.marts.fct_sales"
        " where line_type = 'PRODUCT' and month(happened_at) <= 2 group by 1",
    )
    fewer = sum(value < 0 for value in change.values())
    assert 0 < fewer < len(change) / 2


def test_about_a_fifth_of_customers_buy_again(lake: Path) -> None:
    repeat = answer(lake, "select 1, avg((order_count > 1)::int) from lake.marts.dim_customers")
    assert Decimal("0.1") < repeat[1] < Decimal("0.4")


def test_most_second_orders_come_within_two_months(lake: Path) -> None:
    gap = answer(
        lake,
        "select 1, median(date_diff('day', first.processed_at, second.processed_at))"
        " from lake.marts.fct_orders first join lake.marts.fct_orders second"
        " using (shopify_shop_id, shopify_customer_id)"
        " where first.customer_order_number = 1 and second.customer_order_number = 2",
    )
    assert 7 < gap[1] < 60


def test_returning_customers_bring_more_of_the_orders_as_the_store_ages(lake: Path) -> None:
    share = answer(
        lake,
        "select year(processed_at), avg((customer_order_number > 1)::int)"
        " from lake.marts.fct_orders where customer_order_number is not null group by 1",
    )
    assert Decimal("0.1") < share[2025] < share[2026] < Decimal("0.5")


def test_most_shipped_orders_go_to_the_us_and_california_leads(lake: Path) -> None:
    orders = answer(
        lake,
        "select coalesce(shipping_region, shipping_country_code), count(*)"
        " from lake.marts.fct_orders where shipping_country_code is not null"
        " group by shipping_country_code, rollup (shipping_region)",
    )
    assert orders["US"] > Decimal("0.75") * (orders["US"] + orders["CA"] + orders["GB"])
    assert max(orders, key=lambda place: orders[place]) == "US"
    assert orders["California"] > orders["Texas"] > orders["Vermont"] > 0


def test_destinations_include_hundreds_of_zip_areas_and_city_fallbacks(lake: Path) -> None:
    counts = answer(
        lake,
        "select shipping_country_code, count(distinct shipping_zip)"
        " from lake.marts.fct_orders group by 1",
    )
    assert counts["US"] > 300
    assert counts["CA"] == counts["GB"] == counts[None] == 0
    missing = answer(
        lake,
        "select shipping_region_code, count(*) from lake.marts.fct_orders"
        " where shipping_country_code='US' and shipping_zip is null and shipping_city='Portland'"
        " group by 1",
    )
    assert missing["ME"] > 0
    assert missing["OR"] > 0


def test_in_store_orders_ship_nowhere(lake: Path) -> None:
    shipped = answer(
        lake,
        "select channel, avg((shipping_country_code is not null)::int)"
        " from lake.marts.fct_orders group by 1",
    )
    assert shipped == {"pos": 0, "web": 1}


def test_product_pages_convert_best_and_the_blog_worst(lake: Path) -> None:
    conversion = answer(
        lake,
        "select landing_page_type, sum(sessions_that_completed_checkout) / sum(sessions)"
        " from lake.marts.fct_landing_pages group by 1",
    )
    assert max(conversion, key=conversion.__getitem__) == "Product"
    assert conversion["Blog"] < conversion["Homepage"]


def test_the_best_sellers_pages_draw_the_most_visits(lake: Path) -> None:
    by_type = answer(
        lake,
        "select products.product_type, sum(pages.sessions)"
        " from lake.marts.fct_landing_pages as pages"
        " join lake.marts.dim_product_pages as products on pages.product_handle = products.handle"
        " group by 1",
    )
    sold = answer(
        lake,
        "select product_type, sum(net_revenue_amount) from lake.marts.fct_sales"
        " join lake.marts.dim_products using (shopify_variant_id) group by 1",
    )
    assert max(by_type, key=by_type.__getitem__) in sorted(sold, key=sold.__getitem__)[-3:]


def test_every_product_page_names_a_product_in_the_catalog(lake: Path) -> None:
    orphans = answer(
        lake,
        "select pages.product_handle, count(*) from lake.marts.fct_landing_pages as pages"
        " left join lake.marts.dim_product_pages as products"
        " on pages.product_handle = products.handle"
        " where pages.product_handle is not null and products.handle is null group by 1",
    )
    assert orphans == {}
