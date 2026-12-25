-- One row per Squarespace transaction document: what an order or donation came
-- to after discounts, refunds and fees.
with source as (
    select * from {{ source('squarespace', 'transactions') }}
)

select
    source.id as transaction_id,
    source.sales_order_id as order_id,
    source.customer_email,
    source.voided as is_voided,
    source.payment_gateway_error,
    source.total__currency as currency_code,
    source.total__value as total_amount,
    source.total_sales__value as sales_amount,
    source.total_net_sales__value as net_sales_amount,
    source.total_net_shipping__value as net_shipping_amount,
    source.total_taxes__value as total_tax_amount,
    source.total_net_payment__value as net_payment_amount,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.modified_on') }} as updated_at
from source
