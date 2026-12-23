select * from {{ source('acme_staging', 'stg_tiktok_ads__ad_placement_daily_report') }}
