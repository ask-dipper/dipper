select * from {{ source('acme_staging', 'stg_tiktok_ads__ad_age_gender_daily_report') }}
