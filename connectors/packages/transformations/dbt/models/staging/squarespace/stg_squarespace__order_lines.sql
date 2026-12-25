-- One row per line item of a Squarespace order.
with orders as (
    select * from {{ source('squarespace', 'orders') }}
),

line_items as (
    select * from {{ source('squarespace', 'orders__line_items') }}
)

select
    orders.id as order_id,
    line_items.id as line_item_id,
    line_items.line_item_type,
    line_items.sku,
    line_items.product_name as title,
    line_items.variant_options,
    line_items.product_id,
    line_items.variant_id,
    line_items.quantity as order_line_quantity,
    orders.grand_total__currency as currency_code,
    line_items.unit_price_paid__value as unit_price_amount
from line_items
inner join orders on line_items._dlt_parent_id = orders._dlt_id
