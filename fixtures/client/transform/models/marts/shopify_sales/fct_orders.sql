-- One row per non-test order, cancelled orders included. net_revenue_amount is
-- everything fct_sales has for the order, whatever day it happened: product
-- sales after discounts and refunds, plus shipping, before tax. A refund or an
-- edit changes it. customer_order_number counts a known customer's orders that
-- weren't cancelled, from 1, in the order they were placed. Shopify's IDs keep
-- only their number.
with orders as (
    select
        *,
        regexp_replace(shop_id, '^gid://shopify/[A-Za-z]+/', '') as shop_number,
        regexp_replace(order_id, '^gid://shopify/[A-Za-z]+/', '')
            as order_number,
        regexp_replace(customer_id, '^gid://shopify/[A-Za-z]+/', '')
            as customer_number
    from {{ ref('stg_shopify_orders__orders') }}
    where not is_test
),

sales as (
    select
        shopify_shop_id,
        shopify_order_id,
        sum(net_revenue_amount) as net_revenue_amount
    from {{ ref('fct_sales') }}
    group by shopify_shop_id, shopify_order_id
)

select
    orders.shop_number as shopify_shop_id,
    orders.order_number as shopify_order_id,
    orders.order_name,
    orders.ordered_at,
    orders.processed_at,
    orders.created_at,
    orders.cancelled_at,
    orders.source_name as channel,
    orders.customer_number as shopify_customer_id,
    orders.shop_currency_code as currency_code,
    orders.shipping_address_country_code as shipping_country_code,
    orders.shipping_address_province_code as shipping_region_code,
    orders.shipping_address_province as shipping_region,
    orders.shipping_address_city as shipping_city,
    orders.shipping_address_zip as shipping_zip,
    sales.net_revenue_amount,
    orders.cancelled_at is not null as is_cancelled,
    sha256(lower(trim(orders.order_email))) as email_hash,
    case
        when orders.customer_id is not null and orders.cancelled_at is null
            then row_number() over (
                partition by
                    orders.shop_id,
                    orders.customer_id,
                    orders.cancelled_at is null
                order by orders.ordered_at, orders.order_id
            )
    end as customer_order_number
from orders
left join sales
    on
        orders.shop_number = sales.shopify_shop_id
        and orders.order_number = sales.shopify_order_id
