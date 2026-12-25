-- One row per refund of a payment, dated when it was issued.
with transactions as (
    select * from {{ source('squarespace', 'transactions') }}
),

refunds as (
    select * from {{ source('squarespace', 'transactions__refunds') }}
)

select
    transactions.id as transaction_id,
    transactions.sales_order_id as order_id,
    refunds.payment_id,
    refunds.id as refund_id,
    refunds.external_transaction_id,
    refunds.amount__currency as currency_code,
    refunds.amount__value as total_refunded_amount,
    {{ utc_timestamp('refunds.refunded_on') }} as refunded_at
from refunds
inner join transactions on refunds._dlt_parent_id = transactions._dlt_id
