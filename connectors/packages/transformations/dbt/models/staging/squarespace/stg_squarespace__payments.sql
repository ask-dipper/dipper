-- One row per payment made for a Squarespace order or donation.
with transactions as (
    select * from {{ source('squarespace', 'transactions') }}
),

payments as (
    select * from {{ source('squarespace', 'transactions__payments') }}
)

select
    transactions.id as transaction_id,
    transactions.sales_order_id as order_id,
    payments.id as payment_id,
    payments.provider as payment_provider,
    payments.credit_card_type,
    payments.gift_card_id,
    payments.external_transaction_id,
    payments.amount__currency as currency_code,
    payments.amount__value as payment_amount,
    payments.refunded_amount__value as refunded_amount,
    payments.net_amount__value as net_amount,
    {{ utc_timestamp('payments.paid_on') }} as paid_at
from payments
inner join transactions on payments._dlt_parent_id = transactions._dlt_id
