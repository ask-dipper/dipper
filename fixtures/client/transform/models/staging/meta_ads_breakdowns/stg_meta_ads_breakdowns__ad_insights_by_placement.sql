select * from {{ source('acme_staging', 'stg_meta_ads_breakdowns__ad_insights_by_placement') }}
