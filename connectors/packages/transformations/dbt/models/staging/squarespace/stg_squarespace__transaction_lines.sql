-- One row per item sold in a transaction, with its sales before and after
-- discount.
with transactions as (
    select * from {{ source('squarespace', 'transactions') }}
),

items as (
    select * from {{ source('squarespace', 'transactions__sales_line_items') }}
)

select
    transactions.id as transaction_id,
    transactions.sales_order_id as order_id,
    items.id as transaction_line_id,
    transactions.total__currency as currency_code,
    items.total_sales__value as sales_amount,
    items.discount_amount__value as discount_amount,
    items.total_net_sales__value as net_sales_amount,
    items.total__value as total_amount
from items
inner join transactions on items._dlt_parent_id = transactions._dlt_id
