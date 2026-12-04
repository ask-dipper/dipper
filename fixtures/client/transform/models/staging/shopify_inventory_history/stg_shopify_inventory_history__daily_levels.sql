select * from {{ source('acme_staging', 'stg_shopify_inventory_history__daily_levels') }}
