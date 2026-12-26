-- One row per item line of a Square order.
with orders as (
    select * from {{ source('square', 'orders') }}
),

line_items as (
    select * from {{ source('square', 'orders__line_items') }}
)

select
    orders.id as order_id,
    line_items.uid as line_item_id,
    line_items.item_type as line_item_type,
    line_items.catalog_object_id as variant_id,
    line_items.name as title,
    line_items.variation_name as variant_title,
    line_items.quantity as order_line_quantity,
    orders.total_money__currency as currency_code,
    {{ minor_units_amount(
        'line_items.base_price_money__amount', 'orders.total_money__currency'
    ) }} as unit_price_amount,
    {{ minor_units_amount(
        'line_items.gross_sales_money__amount', 'orders.total_money__currency'
    ) }} as gross_sales_amount,
    {{ minor_units_amount(
        'line_items.total_discount_money__amount',
        'orders.total_money__currency'
    ) }} as discount_amount,
    {{ minor_units_amount(
        'line_items.total_tax_money__amount', 'orders.total_money__currency'
    ) }} as tax_amount,
    {{ minor_units_amount(
        'line_items.total_money__amount', 'orders.total_money__currency'
    ) }} as total_amount
from line_items
inner join orders on line_items._dlt_parent_id = orders._dlt_id
