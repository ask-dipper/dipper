-- One row per Square refund at its latest state.
with source as (
    select * from {{ source('square', 'refunds') }}
)

select
    source.id as refund_id,
    source.payment_id,
    source.order_id,
    source.location_id,
    source.status as refund_status,
    source.amount_money__currency as currency_code,
    {{ minor_units_amount(
        'source.amount_money__amount', 'source.amount_money__currency'
    ) }} as total_refunded_amount,
    {{ utc_timestamp('source.created_at') }} as refunded_at,
    {{ utc_timestamp('source.updated_at') }} as updated_at
from source
