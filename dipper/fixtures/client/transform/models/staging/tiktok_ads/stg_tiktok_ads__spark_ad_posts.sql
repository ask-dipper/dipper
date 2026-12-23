select * from {{ source('acme_staging', 'stg_tiktok_ads__spark_ad_posts') }}
