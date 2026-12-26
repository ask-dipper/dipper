-- One row per Square payment at its latest state.
with source as (
    select * from {{ source('square', 'payments') }}
)

select
    source.id as payment_id,
    source.order_id,
    source.location_id,
    source.status as payment_status,
    source.source_type as payment_type,
    source.application_details__square_product as source_name,
    source.total_money__currency as currency_code,
    {{ minor_units_amount(
        'source.total_money__amount', 'source.total_money__currency'
    ) }} as total_amount,
    {{ minor_units_amount(
        'source.amount_money__amount', 'source.total_money__currency'
    ) }} as payment_amount,
    {{ minor_units_amount(
        'source.tip_money__amount', 'source.total_money__currency'
    ) }} as tip_amount,
    {{ minor_units_amount(
        'source.refunded_money__amount', 'source.total_money__currency'
    ) }} as total_refunded_amount,
    {{ utc_timestamp('source.created_at') }} as paid_at,
    {{ utc_timestamp('source.updated_at') }} as updated_at
from source
