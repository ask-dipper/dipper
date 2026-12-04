select * from {{ source('acme_staging', 'stg_shopify_customers__company_contacts') }}
