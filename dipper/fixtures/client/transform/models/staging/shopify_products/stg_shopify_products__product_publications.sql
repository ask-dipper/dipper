select * from {{ source('acme_staging', 'stg_shopify_products__product_publications') }}
