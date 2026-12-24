select * from {{ source('acme_staging', 'stg_shopify_customers__field_access') }}
