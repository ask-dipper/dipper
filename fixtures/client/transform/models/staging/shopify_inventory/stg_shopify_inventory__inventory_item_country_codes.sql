select * from {{ source('acme_staging', 'stg_shopify_inventory__inventory_item_country_codes') }}
