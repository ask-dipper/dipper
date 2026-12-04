select * from {{ source('acme_staging', 'stg_shopify_sessions__sessions') }}
