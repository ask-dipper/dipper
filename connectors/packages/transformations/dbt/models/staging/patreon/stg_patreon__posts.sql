-- One row per Patreon post published by a campaign.
with source as (
    select * from {{ source('patreon', 'posts') }}
)

select
    source.id as post_id,
    source.campaign_id,
    source.title as post_title,
    source.url as post_url,
    source.is_paid,
    source.is_public,
    source.tiers as entitled_tier_ids,
    source.app_id,
    source.app_status,
    source.embed_url,
    {{ utc_timestamp('source.published_at') }} as published_at
from source
