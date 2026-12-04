select * from {{ source('acme_staging', 'stg_meta_ads_insights__ad_insight_costs_per_action') }}
