-- One row per product in the catalog as it is now, keyed by the handle in its page's path, so
-- landing pages group by the product they show. It reads only the catalog, so a failed catalog
-- load never blocks the landing pages model.
select
    shop_id,
    handle,
    product_id,
    title as product_title,
    nullif(product_type, '') as product_type
from {{ ref('stg_shopify_products__products') }}
