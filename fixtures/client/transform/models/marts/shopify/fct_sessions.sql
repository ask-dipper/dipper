-- One row per hour and group of people's online store sessions. Bots stay out, as they do in
-- Shopify's reports. Hours are UTC, so they line up with orders in any time zone.
select
    shop_id,
    hour_started_at as hour,
    day,
    device_type,
    country_code,
    traffic_type,
    marketing_channel,
    sessions,
    sessions_with_cart_additions,
    sessions_that_reached_checkout,
    sessions_that_completed_checkout
from {{ ref('stg_shopify_sessions__sessions') }}
where not is_bot
