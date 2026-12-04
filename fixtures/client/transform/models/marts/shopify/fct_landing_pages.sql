-- One row per day and landing page of people's online store sessions. Bots stay out, as they
-- do in Shopify's reports. Days are the shop's. Page views and bounces count the sessions that
-- started on the page, so its page views include the other pages those sessions viewed.
-- product_handle is the handle in a product page's path, such as mug in
-- /collections/gifts/products/mug, to join dim_product_pages on.
select
    shop_id,
    day,
    day_started_at as day_start,
    landing_page_type,
    landing_page_path,
    nullif(
        regexp_extract(landing_page_path, '^(/collections/[^/]+)?/products/([^/]+)', 2), ''
    ) as product_handle,
    sessions,
    bounces,
    pageviews,
    sessions_with_cart_additions,
    sessions_that_completed_checkout
from {{ ref('stg_shopify_landing_pages__landing_pages') }}
where not is_bot
