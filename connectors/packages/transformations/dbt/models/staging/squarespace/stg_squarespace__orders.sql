-- One row per Squarespace order at its latest state, whatever its financial
-- status and including test orders.
with source as (
    select * from {{ source('squarespace', 'orders') }}
)

select
    source.id as order_id,
    source.order_number,
    source.customer_id,
    source.testmode as is_test,
    source.channel as source_name,
    source.channel_name,
    source.external_order_reference as source_identifier,
    source.payment_state as financial_status,
    source.fulfillment_status,
    source.shipping_option_name,
    source.grand_total__currency as currency_code,
    source.grand_total__value as total_price_amount,
    source.subtotal__value as subtotal_price_amount,
    source.discount_total__value as total_discounts_amount,
    source.tax_total__value as total_tax_amount,
    source.shipping_total__value as total_shipping_price_amount,
    source.refunded_total__value as total_refunded_amount,
    source.customer_email as order_email,
    source.billing_address__first_name as billing_address_first_name,
    source.billing_address__last_name as billing_address_last_name,
    source.billing_address__address1 as billing_address_address1,
    source.billing_address__address2 as billing_address_address2,
    source.billing_address__city as billing_address_city,
    source.billing_address__state as billing_address_province,
    source.billing_address__postal_code as billing_address_zip,
    source.billing_address__country_code as billing_address_country_code,
    source.billing_address__phone as billing_address_phone,
    source.shipping_address__first_name as shipping_address_first_name,
    source.shipping_address__last_name as shipping_address_last_name,
    source.shipping_address__address1 as shipping_address_address1,
    source.shipping_address__address2 as shipping_address_address2,
    source.shipping_address__city as shipping_address_city,
    source.shipping_address__state as shipping_address_province,
    source.shipping_address__postal_code as shipping_address_zip,
    source.shipping_address__country_code as shipping_address_country_code,
    source.shipping_address__phone as shipping_address_phone,
    source.price_tax_interpretation = 'INCLUSIVE' as is_tax_included,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.modified_on') }} as updated_at,
    {{ utc_timestamp('source.fulfilled_on') }} as fulfilled_at
from source
