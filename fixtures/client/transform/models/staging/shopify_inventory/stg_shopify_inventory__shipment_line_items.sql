select * from {{ source('acme_staging', 'stg_shopify_inventory__shipment_line_items') }}
