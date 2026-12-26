-- One row per payment of a PayPal POS purchase or refund.
with purchases as (
    select * from {{ source('paypal_pos', 'purchases') }}
),

payments as (
    select * from {{ source('paypal_pos', 'purchases__payments') }}
)

select
    payments.uuid as payment_id,
    purchases.purchase_uuid1 as purchase_id,
    payments.references__refunds_payment as refunded_payment_id,
    payments.type as payment_type,
    payments.attributes__card_type as credit_card_type,
    purchases.currency as currency_code,
    {{ minor_units_amount(
        'payments.amount', 'purchases.currency'
    ) }} as payment_amount,
    {{ minor_units_amount(
        'payments.gratuity_amount', 'purchases.currency'
    ) }} as tip_amount,
    {{ utc_timestamp('purchases.timestamp') }} as paid_at
from payments
inner join purchases on payments._dlt_parent_id = purchases._dlt_id
