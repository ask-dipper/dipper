select * from {{ source('acme_staging', 'stg_shopify_discounts__discount_metafields') }}
