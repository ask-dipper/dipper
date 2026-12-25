-- One row per Squarespace product as it is now.
with source as (
    select * from {{ source('squarespace', 'products') }}
)

select
    source.id as product_id,
    source.name as title,
    source.url_slug as handle,
    source.description as description_html,
    source.type as product_type,
    source.store_page_id,
    source.url as online_store_url,
    source.is_visible,
    source.tags,
    source.variant_attributes,
    source.pricing__base_price__currency as price_currency_code,
    source.pricing__base_price__value as base_price_amount,
    source.pricing__sale_price__value as sale_price_amount,
    source.pricing__on_sale as is_on_sale,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.modified_on') }} as updated_at
from source
