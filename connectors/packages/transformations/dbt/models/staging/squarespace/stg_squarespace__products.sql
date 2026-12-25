-- One row per Squarespace product as it is now.
with source as (
    select * from {{ source('squarespace', 'products') }}
)

select
    source.id as product_id,
    source.type as product_type,
    source.store_page_id,
    source.name as product_name,
    source.description as product_description,
    source.url as product_url,
    source.url_slug,
    source.is_visible,
    source.tags,
    source.variant_attributes,
    source.pricing__base_price__currency as currency_code,
    source.pricing__base_price__value as base_price_amount,
    source.pricing__sale_price__value as sale_price_amount,
    source.pricing__on_sale as is_on_sale,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.modified_on') }} as modified_at
from source
