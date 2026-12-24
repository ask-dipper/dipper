-- One row per known customer with a non-cancelled order. Hash the shop and
-- customer together so neither the Shopify identifier nor collisions across
-- shops reach the Cube model. Where they live is where their latest shipped
-- order went; in-store buyers who never ship have none.
with ranked as (
    select
        shopify_shop_id,
        shopify_customer_id,
        shopify_order_id,
        ordered_at,
        channel,
        net_revenue_amount,
        shipping_country_code,
        shipping_region,
        shipping_city,
        row_number() over (
            partition by shopify_shop_id, shopify_customer_id
            order by ordered_at, shopify_order_id
        ) as placed_rank,
        row_number() over (
            partition by
                shopify_shop_id,
                shopify_customer_id,
                shipping_country_code is not null
            order by ordered_at desc, shopify_order_id desc
        ) as shipped_rank
    from {{ ref('fct_orders') }}
    where shopify_customer_id is not null and not is_cancelled
)

select
    cast(avg(net_revenue_amount) as double) as average_order_value,
    sha256(shopify_shop_id || ':' || shopify_customer_id) as customer_key,
    count(*) as order_count,
    max(case when placed_rank = 1 then channel end) as first_order_channel,
    min(ordered_at) as first_order_at,
    max(ordered_at) as last_order_at,
    max(
        case
            when shipped_rank = 1 and shipping_country_code is not null
                then shipping_country_code
        end
    ) as country_code,
    max(
        case
            when shipped_rank = 1 and shipping_country_code is not null
                then shipping_region
        end
    ) as region,
    max(
        case
            when shipped_rank = 1 and shipping_country_code is not null
                then shipping_city
        end
    ) as city
from ranked
group by shopify_shop_id, shopify_customer_id
