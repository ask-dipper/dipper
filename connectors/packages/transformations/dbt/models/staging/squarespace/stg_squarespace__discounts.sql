-- One row per discount of the site as it is now: active, scheduled or expired.
with source as (
    select * from {{ source('squarespace', 'discounts') }}
)

select
    source.id as discount_id,
    source.name as title,
    source.status,
    source.trigger__type as trigger_type,
    source.trigger__promo_code as discount_code,
    source.template__type as discount_type,
    source.template__discount_amount__currency as currency_code,
    source.template__discount_amount__value as discount_amount,
    source.template__max_applications_per_cart as uses_per_order_limit,
    source.criteria__type as criteria_type,
    source.criteria__product_id as required_product_id,
    source.criteria__minimum_cart_total__currency
        as minimum_subtotal_currency_code,
    source.criteria__minimum_cart_total__value as minimum_subtotal_amount,
    source.criteria__criteria_product_ids as buys_product_ids,
    source.criteria__required_full_price_quantity as buys_quantity,
    source.criteria__reward_product_ids as gets_product_ids,
    source.criteria__eligible_for_discount_quantity as gets_quantity,
    source.is_limited_uses as is_usage_limited,
    source.max_uses_allowed as usage_limit,
    source.is_once_per_customer as applies_once_per_customer,
    source.number_of_uses as usage_count,
    coalesce(source.template__percentage, source.template__discount_percentage)
        as discount_percentage,
    {{ utc_timestamp('source.valid_from') }} as starts_at,
    {{ utc_timestamp('source.valid_to') }} as ends_at,
    {{ utc_timestamp('source.last_redeemed_at') }} as last_redeemed_at
from source
