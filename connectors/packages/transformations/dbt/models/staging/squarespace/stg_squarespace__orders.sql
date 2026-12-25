-- One row per Squarespace order at its latest state, whatever its payment state
-- and including test orders.
with source as (
    select * from {{ source('squarespace', 'orders') }}
)

select
    source.id as order_id,
    source.order_number,
    source.channel,
    source.channel_name,
    source.external_order_reference,
    source.customer_id,
    source.customer_email,
    source.testmode as is_test,
    source.fulfillment_status,
    source.payment_state,
    source.price_tax_interpretation,
    source.shipping_option_name,
    source.grand_total__currency as currency_code,
    source.grand_total__value as grand_total_amount,
    source.subtotal__value as subtotal_amount,
    source.shipping_total__value as shipping_amount,
    source.discount_total__value as discount_amount,
    source.tax_total__value as tax_amount,
    source.refunded_total__value as refunded_amount,
    source.billing_address__city as billing_city,
    source.billing_address__state as billing_state,
    source.billing_address__postal_code as billing_postal_code,
    source.billing_address__country_code as billing_country_code,
    source.shipping_address__city as shipping_city,
    source.shipping_address__state as shipping_state,
    source.shipping_address__postal_code as shipping_postal_code,
    source.shipping_address__country_code as shipping_country_code,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.modified_on') }} as modified_at,
    {{ utc_timestamp('source.fulfilled_on') }} as fulfilled_at
from source
