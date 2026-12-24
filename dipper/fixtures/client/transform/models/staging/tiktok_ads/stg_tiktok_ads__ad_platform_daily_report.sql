select * from {{ source('acme_staging', 'stg_tiktok_ads__ad_platform_daily_report') }}
