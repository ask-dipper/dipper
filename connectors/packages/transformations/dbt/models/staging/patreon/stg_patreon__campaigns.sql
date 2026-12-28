-- One row per Patreon campaign owned by the authorized creator.
with source as (
    select * from {{ source('patreon', 'campaigns') }}
)

select
    source.id as campaign_id,
    source.name as campaign_name,
    source.vanity,
    source.url as campaign_url,
    source.pledge_url,
    source.creation_name,
    source.pay_per_name,
    source.one_liner,
    upper(source.currency) as currency_code,
    source.patron_count,
    source.is_monthly,
    source.is_charged_immediately,
    source.is_nsfw,
    source.is_eligible_for_live,
    source.has_rss,
    source.has_sent_rss_notify,
    source.show_earnings,
    source.discord_server_id,
    {{ utc_timestamp('source.created_at') }} as created_at,
    {{ utc_timestamp('source.published_at') }} as published_at
from source
