-- One row per Gumroad product in the seller's catalog.
with source as (
    select * from {{ source('gumroad', 'products') }}
)

select
    source.id as product_id,
    source.name as product_name,
    source.custom_permalink,
    source.short_url,
    source.published as is_published,
    source.deleted as is_deleted,
    upper(source.currency) as currency_code,
    {{ minor_units_amount(
        'source.price', 'upper(source.currency)'
    ) }} as price_amount,
    source.customizable_price as has_customizable_price,
    source.require_shipping as requires_shipping,
    source.max_purchase_count,
    source.subscription_duration,
    source.is_tiered_membership,
    source.is_preorder,
    source.is_in_preorder_state,
    {{ utc_timestamp('source.release_at') }} as release_at,
    source.sales_count,
    cast(source.sales_usd_cents * 0.01 as decimal(38, 9))
        as total_sales_usd_amount,
    source.taxonomy_id,
    source.category as category_path,
    source.category_label,
    source.tags,
    source.recurrences
from source
