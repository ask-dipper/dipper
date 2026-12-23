select * from {{ source('acme_staging', 'stg_shopify_costs__sale_costs') }}
