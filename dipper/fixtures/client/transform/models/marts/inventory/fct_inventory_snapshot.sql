-- Current inventory position per SKU and location enriched with 30-day trailing unit velocity.
with latest_sale as (
    select max(happened_at) as latest_at from {{ ref('fct_sales') }}
),

sales_30d as (
    select
        sales.shopify_variant_id,
        sum(case when sales.line_type = 'PRODUCT' and sales.quantity > 0 then sales.quantity else 0 end)
            as units_sold_30d
    from {{ ref('fct_sales') }} as sales
    cross join latest_sale
    where sales.happened_at >= latest_sale.latest_at - interval '30 days'
    group by sales.shopify_variant_id
),

items as (
    select
        inventory_item_id,
        regexp_replace(variant_id, '^gid://shopify/[A-Za-z]+/', '') as shopify_variant_id,
        unit_cost_amount
    from {{ ref('stg_shopify_inventory__inventory_items') }}
)

select
    levels.inventory_level_id,
    levels.inventory_item_id,
    items.shopify_variant_id,
    products.sku,
    products.product_title,
    products.variant_title,
    products.product_type,
    locations.name as location_name,
    coalesce(levels.available_quantity, 0) as available_quantity,
    coalesce(levels.on_hand_quantity, 0) as on_hand_quantity,
    coalesce(levels.committed_quantity, 0) as committed_quantity,
    coalesce(levels.incoming_quantity, 0) as incoming_quantity,
    coalesce(levels.safety_stock_quantity, 0) as safety_stock_quantity,
    items.unit_cost_amount as unit_cost,
    coalesce(levels.on_hand_quantity, 0) * coalesce(items.unit_cost_amount, 0) as inventory_value,
    coalesce(sales_30d.units_sold_30d, 0) as units_sold_30d,
    round(coalesce(sales_30d.units_sold_30d, 0) / 30.0, 2) as daily_velocity,
    case
        when coalesce(sales_30d.units_sold_30d, 0) > 0
            then round(coalesce(levels.available_quantity, 0) * 30.0 / sales_30d.units_sold_30d, 1)
    end as days_of_supply,
    case
        when coalesce(levels.available_quantity, 0) <= 0 then 'Out of Stock'
        when
            coalesce(sales_30d.units_sold_30d, 0) > 0
            and (coalesce(levels.available_quantity, 0) * 30.0 / sales_30d.units_sold_30d) < 14
            then 'Low Stock (<14d)'
        when
            coalesce(sales_30d.units_sold_30d, 0) = 0
            or (coalesce(levels.available_quantity, 0) * 30.0 / sales_30d.units_sold_30d) > 120
            then 'Overstock (>120d)'
        else 'Healthy'
    end as stock_status
from {{ ref('stg_shopify_inventory__inventory_levels') }} as levels
inner join items
    on levels.inventory_item_id = items.inventory_item_id
inner join {{ ref('stg_shopify_inventory__locations') }} as locations
    on levels.location_id = locations.location_id
left join {{ ref('dim_products') }} as products
    on items.shopify_variant_id = products.shopify_variant_id
left join sales_30d
    on items.shopify_variant_id = sales_30d.shopify_variant_id
