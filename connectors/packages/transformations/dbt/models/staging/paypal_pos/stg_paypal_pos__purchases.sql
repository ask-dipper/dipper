-- One row per PayPal POS purchase or refund.
with source as (
    select * from {{ source('paypal_pos', 'purchases') }}
)

select
    source.purchase_uuid1 as purchase_id,
    source.purchase_number,
    source.global_purchase_number,
    source.source as source_name,
    source.refund as is_refund,
    source.refunds_purchase_uuid1 as refunded_purchase_id,
    source.custom_amount_sale as is_custom_sale,
    source.exchange_type,
    source.return_exchange_purchase_uuid as exchange_return_purchase_id,
    source.sale_exchange_purchase_uuid as exchange_sale_purchase_id,
    source.country as country_code,
    source.gps_coordinates__latitude as latitude,
    source.gps_coordinates__longitude as longitude,
    source.taxation_type as tax_type,
    source.taxation_mode as tax_mode,
    source.currency as currency_code,
    {{ minor_units_amount(
        'source.amount', 'source.currency'
    ) }} as total_price_amount,
    {{ minor_units_amount(
        'source.vat_amount', 'source.currency'
    ) }} as total_tax_amount,
    {{ minor_units_amount(
        'source.service_charge__amount', 'source.currency'
    ) }} as service_charge_amount,
    {{ utc_timestamp('source.timestamp') }} as created_at
from source
