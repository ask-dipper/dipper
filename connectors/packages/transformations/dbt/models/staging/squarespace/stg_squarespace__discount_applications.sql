-- One row per discount redeemed on a Squarespace order.
with orders as (
    select * from {{ source('squarespace', 'orders') }}
),

discount_lines as (
    select * from {{ source('squarespace', 'orders__discount_lines') }}
)

select
    orders.id as order_id,
    discount_lines._dlt_list_idx as application_index,
    discount_lines.promo_code as discount_code,
    discount_lines.name as discount_title,
    discount_lines.description as discount_description,
    orders.grand_total__currency as currency_code,
    discount_lines.amount__value as discount_amount
from discount_lines
inner join orders on discount_lines._dlt_parent_id = orders._dlt_id
