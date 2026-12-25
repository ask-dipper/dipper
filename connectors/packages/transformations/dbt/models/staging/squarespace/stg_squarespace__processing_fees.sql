-- One row per fee the payment gateway charged on a payment.
with transactions as (
    select * from {{ source('squarespace', 'transactions') }}
),

processing_fees as (
    select * from {{ source('squarespace', 'transactions__processing_fees') }}
)

select
    transactions.id as transaction_id,
    transactions.sales_order_id as order_id,
    processing_fees.payment_id,
    processing_fees.id as processing_fee_id,
    processing_fees.amount__currency as currency_code,
    processing_fees.amount__value as fee_amount,
    processing_fees.refunded_amount__value as refunded_fee_amount,
    processing_fees.net_amount__value as net_fee_amount,
    processing_fees.exchange_rate,
    processing_fees.amount_gateway_currency__currency as gateway_currency_code,
    processing_fees.amount_gateway_currency__value as gateway_fee_amount
from processing_fees
inner join transactions on processing_fees._dlt_parent_id = transactions._dlt_id
