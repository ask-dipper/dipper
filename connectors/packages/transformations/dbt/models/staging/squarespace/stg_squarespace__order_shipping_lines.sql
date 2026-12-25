-- One row per shipping option chosen on a Squarespace order.
with orders as (
    select * from {{ source('squarespace', 'orders') }}
),

shipping_lines as (
    select * from {{ source('squarespace', 'orders__shipping_lines') }}
)

select
    orders.id as order_id,
    shipping_lines._dlt_list_idx as shipping_line_index,
    shipping_lines.method as shipping_method,
    orders.grand_total__currency as currency_code,
    shipping_lines.amount__value as shipping_amount
from shipping_lines
inner join orders on shipping_lines._dlt_parent_id = orders._dlt_id
