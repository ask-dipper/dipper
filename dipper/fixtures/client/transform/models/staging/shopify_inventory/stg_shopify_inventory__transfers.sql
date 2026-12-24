select * from {{ source('acme_staging', 'stg_shopify_inventory__transfers') }}
