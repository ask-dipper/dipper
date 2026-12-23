-- Daily Meta Ads placement breakdown with attributed purchases and video metrics.
with actions as (
    select
        ad_id,
        report_date,
        publisher_platform,
        platform_position,
        sum(coalesce(action_quantity, 0)) as purchases,
        sum(coalesce(action_value_amount, 0)) as purchase_value
    from {{ ref('stg_meta_ads_breakdowns__ad_insight_actions_by_placement') }}
    where action_type = 'purchase'
    group by ad_id, report_date, publisher_platform, platform_position
)

select
    insights.ad_id
    || ':'
    || insights.publisher_platform
    || ':'
    || insights.platform_position
    || ':'
    || cast(insights.report_date as varchar) as placement_day_key,
    (insights.report_date::timestamp at time zone 'America/New_York') at time zone 'UTC'
        as report_date,
    insights.publisher_platform,
    insights.platform_position,
    case
        when insights.publisher_platform = 'instagram' and insights.platform_position = 'instagram_reels'
            then 'Instagram Reels'
        when insights.publisher_platform = 'instagram' and insights.platform_position = 'instagram_stories'
            then 'Instagram Stories'
        when insights.publisher_platform = 'instagram' and insights.platform_position = 'feed'
            then 'Instagram Feed'
        when insights.publisher_platform = 'facebook' and insights.platform_position = 'feed'
            then 'Facebook Feed'
        when insights.publisher_platform = 'facebook' and insights.platform_position = 'facebook_reels'
            then 'Facebook Reels'
        else insights.publisher_platform || ' ' || insights.platform_position
    end as placement_label,
    campaigns.campaign_name,
    coalesce(insights.spend_amount, 0) as spend,
    coalesce(insights.impressions, 0) as impressions,
    coalesce(insights.clicks, 0) as clicks,
    coalesce(insights.inline_link_clicks, 0) as inline_link_clicks,
    coalesce(insights.video_plays, 0) as video_plays,
    coalesce(insights.video_thruplays, 0) as video_thruplays,
    coalesce(actions.purchases, 0) as purchases,
    coalesce(actions.purchase_value, 0) as purchase_value
from {{ ref('stg_meta_ads_breakdowns__ad_insights_by_placement') }} as insights
left join actions
    on
        insights.ad_id = actions.ad_id
        and insights.report_date = actions.report_date
        and insights.publisher_platform = actions.publisher_platform
        and insights.platform_position = actions.platform_position
left join {{ ref('stg_meta_ads_objects__campaigns') }} as campaigns
    on insights.campaign_id = campaigns.campaign_id
