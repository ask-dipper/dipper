-- One row per variant in the catalog as it is now, with its product's fields,
-- so sales group by product, type, size, and launch on shopify_variant_id. A
-- product sold and since deleted has no row. It reads only the catalog, so a
-- failed catalog load never blocks the sales models. Shopify's IDs keep only
-- their number.
with sizes as (
    select
        shop_id,
        product_id,
        variant_id,
        min(option_value) as size
    from {{ source('staging', 'stg_shopify_products__variant_options') }}
    where lower(option_name) = 'size'
    group by shop_id, product_id, variant_id
)

select
    regexp_replace(variants.variant_id, '^gid://shopify/[A-Za-z]+/', '') as shopify_variant_id,
    regexp_replace(variants.shop_id, '^gid://shopify/[A-Za-z]+/', '') as shopify_shop_id,
    regexp_replace(variants.product_id, '^gid://shopify/[A-Za-z]+/', '') as shopify_product_id,
    products.title as product_title,
    variants.sku,
    sizes.size,
    products.status,
    variants.price_currency_code as currency_code,
    variants.price_amount,
    nullif(variants.title, 'Default Title') as variant_title,
    nullif(products.product_type, '') as product_type,
    nullif(products.vendor, '') as vendor,
    coalesce(products.published_at, products.created_at) as launched_at
from {{ source('staging', 'stg_shopify_products__variants') }} as variants
inner join {{ source('staging', 'stg_shopify_products__products') }} as products
    on
        variants.shop_id = products.shop_id
        and variants.product_id = products.product_id
left join sizes
    on
        variants.shop_id = sizes.shop_id
        and variants.product_id = sizes.product_id
        and variants.variant_id = sizes.variant_id
