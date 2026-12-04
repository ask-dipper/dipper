-- Unified daily paid acquisition performance across Meta Ads, Google Ads, and TikTok Ads.
with meta_purchase_actions as (
    select
        ad_id,
        report_date,
        sum(coalesce(action_value, 0)) as conversions
    from {{ ref('stg_meta_ads_insights__ad_insight_actions') }}
    where action_type = 'purchase'
    group by ad_id, report_date
),

meta_purchase_values as (
    select
        ad_id,
        report_date,
        sum(coalesce(action_value, 0)) as conversion_value
    from {{ ref('stg_meta_ads_insights__ad_insight_action_values') }}
    where action_type = 'purchase'
    group by ad_id, report_date
),

meta as (
    select
        'Meta:' || insights.ad_id || ':' || cast(insights.report_date as varchar) as ad_day_key,
        (insights.report_date::timestamp at time zone 'America/New_York') at time zone 'UTC'
            as report_date,
        insights.report_date as report_day,
        'Meta' as platform,
        insights.campaign_id,
        campaigns.campaign_name,
        case
            when campaigns.campaign_name like '%Retargeting%' then 'Retargeting'
            when campaigns.campaign_name like '%Holiday%' then 'Seasonal'
            when campaigns.campaign_name like '%Advantage+%' then 'Advantage+'
            else 'Prospecting'
        end as campaign_type,
        ad_sets.ad_set_name as ad_group_name,
        ads.ad_name,
        coalesce(insights.spend_amount, 0) as spend,
        coalesce(insights.impressions, 0) as impressions,
        coalesce(insights.clicks, 0) as clicks,
        coalesce(actions.conversions, 0) as conversions,
        coalesce(action_values.conversion_value, 0) as conversion_value,
        coalesce(insights.video_plays, 0) as video_plays,
        coalesce(insights.video_thruplays, 0) as video_completions
    from {{ ref('stg_meta_ads_insights__ad_insights') }} as insights
    left join meta_purchase_actions as actions
        on insights.ad_id = actions.ad_id and insights.report_date = actions.report_date
    left join meta_purchase_values as action_values
        on insights.ad_id = action_values.ad_id and insights.report_date = action_values.report_date
    left join {{ ref('stg_meta_ads_objects__campaigns') }} as campaigns
        on insights.campaign_id = campaigns.campaign_id
    left join {{ ref('stg_meta_ads_objects__ad_sets') }} as ad_sets
        on insights.ad_set_id = ad_sets.ad_set_id
    left join {{ ref('stg_meta_ads_objects__ads') }} as ads
        on insights.ad_id = ads.ad_id
),

google as (
    select
        'Google:' || ad_daily.ad_id || ':' || cast(ad_daily.report_date as varchar) as ad_day_key,
        (ad_daily.report_date::timestamp at time zone 'America/New_York') at time zone 'UTC'
            as report_date,
        ad_daily.report_date as report_day,
        'Google' as platform,
        ads.campaign_id,
        campaigns.campaign_name,
        case
            when campaigns.campaign_name like 'Brand%' then 'Brand Search'
            when campaigns.advertising_channel_type = 'PERFORMANCE_MAX' then 'Performance Max'
            when campaigns.advertising_channel_type = 'SHOPPING' then 'Shopping'
            when campaigns.advertising_channel_type = 'DEMAND_GEN' then 'Demand Gen'
            else 'Non-Brand Search'
        end as campaign_type,
        ad_groups.ad_group_name,
        ads.ad_name,
        coalesce(ad_daily.cost_amount, 0) as spend,
        coalesce(ad_daily.impressions, 0) as impressions,
        coalesce(ad_daily.clicks, 0) as clicks,
        coalesce(ad_daily.conversions, 0) as conversions,
        coalesce(ad_daily.conversions_value_amount, 0) as conversion_value,
        0::bigint as video_plays,
        0::bigint as video_completions
    from {{ ref('stg_google_ads__ad_daily') }} as ad_daily
    left join {{ ref('stg_google_ads__ads') }} as ads
        on ad_daily.ad_id = ads.ad_id
    left join {{ ref('stg_google_ads__ad_groups') }} as ad_groups
        on ad_daily.ad_group_id = ad_groups.ad_group_id
    left join {{ ref('stg_google_ads__campaigns') }} as campaigns
        on ads.campaign_id = campaigns.campaign_id
),

tiktok as (
    select
        'TikTok:' || daily.ad_id || ':' || cast(daily.report_date as varchar) as ad_day_key,
        (daily.report_date::timestamp at time zone 'America/New_York') at time zone 'UTC'
            as report_date,
        daily.report_date as report_day,
        'TikTok' as platform,
        ads.campaign_id,
        campaigns.campaign_name,
        case
            when campaigns.campaign_name like '%Retargeting%' then 'Retargeting'
            when campaigns.campaign_name like '%Spark%' then 'Creator Spark'
            else 'UGC Prospecting'
        end as campaign_type,
        ad_groups.ad_group_name,
        ads.ad_name,
        coalesce(daily.spend_amount, 0) as spend,
        coalesce(daily.impressions, 0) as impressions,
        coalesce(daily.clicks, 0) as clicks,
        coalesce(daily.conversions, 0)::decimal(38, 9) as conversions,
        (coalesce(daily.complete_payments, 0) * 84.0)::decimal(38, 9) as conversion_value,
        coalesce(daily.video_plays, 0) as video_plays,
        coalesce(daily.video_views_p100, 0) as video_completions
    from {{ ref('stg_tiktok_ads__ad_daily_report') }} as daily
    left join {{ ref('stg_tiktok_ads__ads') }} as ads
        on daily.ad_id = ads.ad_id
    left join {{ ref('stg_tiktok_ads__ad_groups') }} as ad_groups
        on ads.ad_group_id = ad_groups.ad_group_id
    left join {{ ref('stg_tiktok_ads__campaigns') }} as campaigns
        on ads.campaign_id = campaigns.campaign_id
)

select * from meta
union all
select * from google
union all
select * from tiktok
