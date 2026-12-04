select * from {{ source('acme_staging', 'stg_shopify_orders__shipping_lines') }}
