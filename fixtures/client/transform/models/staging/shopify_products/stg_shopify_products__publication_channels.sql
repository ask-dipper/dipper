select * from {{ source('acme_staging', 'stg_shopify_products__publication_channels') }}
