select * from {{ source('acme_staging', 'stg_shopify_orders__discount_applications') }}
