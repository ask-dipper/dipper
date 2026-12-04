select * from {{ source('acme_staging', 'stg_shopify_landing_pages__landing_pages') }}
