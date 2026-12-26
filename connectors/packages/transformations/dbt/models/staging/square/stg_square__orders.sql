-- One row per Square order at its latest state.
with source as (
    select * from {{ source('square', 'orders') }}
)

select
    source.id as order_id,
    source.location_id,
    source.customer_id,
    source.source__name as source_name,
    source.state as order_status,
    source.total_money__currency as currency_code,
    {{ minor_units_amount(
        'source.total_money__amount', 'source.total_money__currency'
    ) }} as total_price_amount,
    {{ minor_units_amount(
        'source.total_tax_money__amount', 'source.total_money__currency'
    ) }} as total_tax_amount,
    {{ minor_units_amount(
        'source.total_discount_money__amount', 'source.total_money__currency'
    ) }} as total_discounts_amount,
    {{ minor_units_amount(
        'source.total_tip_money__amount', 'source.total_money__currency'
    ) }} as total_tip_amount,
    {{ minor_units_amount(
        'source.total_service_charge_money__amount',
        'source.total_money__currency'
    ) }} as total_service_charge_amount,
    {{ minor_units_amount(
        'source.return_amounts__total_money__amount',
        'source.total_money__currency'
    ) }} as total_returned_amount,
    {{ minor_units_amount(
        'source.net_amounts__total_money__amount',
        'source.total_money__currency'
    ) }} as net_total_amount,
    {{ minor_units_amount(
        'source.net_amounts__tax_money__amount', 'source.total_money__currency'
    ) }} as net_tax_amount,
    {{ minor_units_amount(
        'source.net_amounts__discount_money__amount',
        'source.total_money__currency'
    ) }} as net_discounts_amount,
    {{ minor_units_amount(
        'source.net_amounts__tip_money__amount', 'source.total_money__currency'
    ) }} as net_tip_amount,
    {{ utc_timestamp('source.created_at') }} as created_at,
    {{ utc_timestamp('source.updated_at') }} as updated_at,
    {{ utc_timestamp('source.closed_at') }} as closed_at
from source
