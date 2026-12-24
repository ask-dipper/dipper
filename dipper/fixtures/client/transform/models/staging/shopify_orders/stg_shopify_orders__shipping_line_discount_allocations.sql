select * from {{ source('acme_staging', 'stg_shopify_orders__shipping_line_discount_allocations') }}
