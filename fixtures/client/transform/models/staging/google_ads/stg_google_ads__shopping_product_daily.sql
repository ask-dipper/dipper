select * from {{ source('acme_staging', 'stg_google_ads__shopping_product_daily') }}
