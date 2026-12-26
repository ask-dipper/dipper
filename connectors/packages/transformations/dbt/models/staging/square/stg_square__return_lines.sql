-- One row per item line given back in a Square order.
with orders as (
    select * from {{ source('square', 'orders') }}
),

return_lines as (
    select * from {{ source('square', 'orders__return_line_items') }}
)

select
    orders.id as order_id,
    return_lines._dlt_list_idx as return_line_index,
    return_lines.uid as return_line_item_id,
    return_lines.source_order_id as sold_order_id,
    return_lines.source_line_item_uid as sold_line_item_id,
    return_lines.catalog_object_id as variant_id,
    return_lines.name as title,
    return_lines.variation_name as variant_title,
    return_lines.quantity as returned_quantity,
    orders.total_money__currency as currency_code,
    {{ minor_units_amount(
        'return_lines.gross_return_money__amount',
        'orders.total_money__currency'
    ) }} as gross_return_amount,
    {{ minor_units_amount(
        'return_lines.total_discount_money__amount',
        'orders.total_money__currency'
    ) }} as discount_amount,
    {{ minor_units_amount(
        'return_lines.total_tax_money__amount', 'orders.total_money__currency'
    ) }} as tax_amount,
    {{ minor_units_amount(
        'return_lines.total_money__amount', 'orders.total_money__currency'
    ) }} as total_amount
from return_lines
inner join orders on return_lines._dlt_parent_id = orders._dlt_id
