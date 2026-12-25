-- One row per discount of the site as it is now: active, scheduled or expired.
with source as (
    select * from {{ source('squarespace', 'discounts') }}
)

select
    source.id as discount_id,
    source.name as discount_name,
    source.status as discount_status,
    source.trigger__type as trigger_type,
    source.trigger__promo_code as promo_code,
    source.template__type as discount_type,
    source.template__discount_amount__currency as currency_code,
    source.template__discount_amount__value as discount_amount,
    source.template__max_applications_per_cart as max_applications_per_cart,
    source.criteria__type as criteria_type,
    source.criteria__product_id as required_product_id,
    source.criteria__minimum_cart_total__currency as minimum_cart_currency_code,
    source.criteria__minimum_cart_total__value as minimum_cart_amount,
    source.criteria__criteria_product_ids as required_product_ids,
    source.criteria__required_full_price_quantity as required_quantity,
    source.criteria__reward_product_ids as reward_product_ids,
    source.criteria__eligible_for_discount_quantity as reward_quantity,
    source.is_limited_uses,
    source.max_uses_allowed,
    source.is_once_per_customer,
    source.number_of_uses as use_count,
    coalesce(source.template__percentage, source.template__discount_percentage)
        as discount_percentage,
    {{ utc_timestamp('source.valid_from') }} as valid_from,
    {{ utc_timestamp('source.valid_to') }} as valid_to,
    {{ utc_timestamp('source.last_redeemed_at') }} as last_redeemed_at
from source
