-- One row per Patreon membership tier, priced in its campaign's currency.
with tiers as (
    select * from {{ source('patreon', 'tiers') }}
),

campaigns as (
    select
        id as campaign_id,
        upper(currency) as currency_code
    from {{ source('patreon', 'campaigns') }}
)

select
    tiers.id as tier_id,
    tiers.campaign_id,
    tiers.title as tier_title,
    tiers.description as tier_description,
    campaigns.currency_code,
    {{ minor_units_amount(
        'tiers.amount_cents', 'campaigns.currency_code'
    ) }} as tier_price_amount,
    tiers.patron_count,
    tiers.post_count,
    tiers.remaining as remaining_count,
    tiers.user_limit,
    tiers.published as is_published,
    tiers.requires_shipping,
    tiers.url as tier_url,
    tiers.image_url,
    tiers.discord_role_ids,
    {{ utc_timestamp('tiers.created_at') }} as created_at,
    {{ utc_timestamp('tiers.edited_at') }} as edited_at,
    {{ utc_timestamp('tiers.published_at') }} as published_at,
    {{ utc_timestamp('tiers.unpublished_at') }} as unpublished_at
from tiers
left join campaigns on tiers.campaign_id = campaigns.campaign_id
