"""The customer mart uses one hashed identity per shop and excludes cancelled orders."""

from pathlib import Path

import duckdb

SQL = (
    Path(__file__).parents[3]
    / "fixtures/client/transform/models/marts/shopify_sales/dim_customers.sql"
)


def test_customer_mart_grain_and_traits() -> None:
    with duckdb.connect() as connection:
        connection.execute("""
            create table fct_orders as select * from (values
            ('shop-a','one','c1',timestamp '2025-01-01',false,100,'web','US','Ohio','Columbus'),
            ('shop-a','two','c1',timestamp '2025-01-04',false,200,'pos',null,null,null),
            ('shop-a','three','c1',timestamp '2025-01-05',true,900,'web','CA','Ontario','Toronto'),
            ('shop-a','four',null,timestamp '2025-01-06',false,50,'web','GB','England','London'),
            ('shop-b','five','c1',timestamp '2025-01-01',false,70,'pos',null,null,null),
            ('shop-c','six','c2',timestamp '2025-01-01',false,null,'web','US','Texas','Houston')
            ) t(shopify_shop_id,shopify_order_id,shopify_customer_id,ordered_at,
              is_cancelled,net_revenue_amount,channel,
              shipping_country_code,shipping_region,shipping_city)
        """)
        query = SQL.read_text().replace("{{ ref('fct_orders') }}", "fct_orders")
        connection.execute(f"create table customers as {query}")
        rows = connection.execute(
            "select order_count, average_order_value, first_order_channel, length(customer_key) "
            "from customers where average_order_value is not null order by order_count"
        ).fetchall()
        assert rows == [(1, 70, "pos", 64), (2, 150, "web", 64)]
        assert connection.execute(
            "select count(distinct customer_key) from customers"
        ).fetchone() == (3,)

        # An unknown net revenue remains unknown, not zero or a dropped customer.
        assert connection.execute(
            "select order_count from customers where average_order_value is null"
        ).fetchall() == [(1,)]

        # A customer lives where their latest shipped, non-cancelled order went, or nowhere known.
        assert connection.execute(
            "select order_count, country_code, region, city from customers"
            " order by order_count, city"
        ).fetchall() == [
            (1, "US", "Texas", "Houston"),
            (1, None, None, None),
            (2, "US", "Ohio", "Columbus"),
        ]
