select * from {{ source('acme_staging', 'stg_google_ads__keyword_daily') }}
