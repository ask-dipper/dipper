-- One row per Gumroad sale, merged at its latest state.
with source as (
    select * from {{ source('gumroad', 'sales') }}
)

select
    source.id as sale_id,
    source.order_id,
    source.seller_id,
    source.product_id,
    source.product_name,
    source.product_permalink,
    source.purchaser_id,
    source.email,
    source.subscription_id,
    source.license_id,
    upper(source.currency) as currency_code,
    {{ minor_units_amount(
        'source.price', 'upper(source.currency)'
    ) }} as price_amount,
    {{ minor_units_amount(
        'source.gumroad_fee', 'upper(source.currency)'
    ) }} as gumroad_fee_amount,
    {{ minor_units_amount(
        'source.tax_cents', 'upper(source.currency)'
    ) }} as tax_amount,
    {{ minor_units_amount(
        'source.shipping_cents', 'upper(source.currency)'
    ) }} as shipping_amount,
    {{ minor_units_amount(
        'source.variants_price_cents', 'upper(source.currency)'
    ) }} as variants_price_amount,
    cast(source.tip_cents * 0.01 as decimal(38, 9)) as tip_usd_amount,
    upper(source.processor_fee_currency) as processor_fee_currency_code,
    {{ minor_units_amount(
        'source.processor_fee_cents', 'upper(source.processor_fee_currency)'
    ) }} as processor_fee_amount,
    cast(source.amount_refundable_in_currency as decimal(38, 9))
        as refundable_amount,
    upper(source.buyer_presentment__currency) as buyer_currency_code,
    {{ minor_units_amount(
        'source.buyer_presentment__price_cents',
        'upper(source.buyer_presentment__currency)'
    ) }} as buyer_price_amount,
    {{ minor_units_amount(
        'source.buyer_presentment__tip_cents',
        'upper(source.buyer_presentment__currency)'
    ) }} as buyer_tip_amount,
    {{ minor_units_amount(
        'source.buyer_presentment__seller_tax_cents',
        'upper(source.buyer_presentment__currency)'
    ) }} as buyer_seller_tax_amount,
    {{ minor_units_amount(
        'source.buyer_presentment__gumroad_tax_cents',
        'upper(source.buyer_presentment__currency)'
    ) }} as buyer_gumroad_tax_amount,
    source.tax_label,
    source.tax_included_in_price as is_tax_included_in_price,
    source.payment_processor,
    source.processor_transaction_id,
    source.quantity,
    source.paid as is_paid,
    source.refunded as is_refunded,
    source.partially_refunded as is_partially_refunded,
    source.chargedback as is_chargedback,
    source.disputed as is_disputed,
    source.dispute_won as is_dispute_won,
    source.cancelled as is_cancelled,
    source.ended as is_ended,
    source.recurring_charge as is_recurring_charge,
    source.is_recurring_billing,
    source.access_revoked as is_access_revoked,
    source.sent_abandoned_cart_email,
    source.is_product_physical,
    source.is_additional_contribution,
    source.discover_fee_charged as has_discover_fee,
    source.is_gift_sender_purchase,
    source.is_gift_receiver_purchase,
    source.can_contact,
    source.is_following,
    source.license_disabled as is_license_disabled,
    source.license_uses,
    source.product_has_variants,
    source.has_variants,
    source.has_custom_fields,
    source.subscription_duration,
    source.variants,
    source.product_rating,
    source.reviews_count,
    source.average_rating,
    source.referrer,
    source.utm_source,
    source.utm_medium,
    source.utm_campaign,
    source.utm_term,
    source.utm_content,
    {{ utc_timestamp('source.created_at') }} as created_at,
    {{ utc_timestamp('source.preorder_authorization_time') }}
        as preorder_authorized_at,
    {{ utc_timestamp('source.cancellation_date') }} as cancelled_at,
    {{ utc_timestamp('source.subscription_end_date') }} as subscription_ended_at
from source
