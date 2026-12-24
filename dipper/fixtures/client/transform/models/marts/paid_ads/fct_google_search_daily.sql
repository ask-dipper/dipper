-- Daily Google Ads search keyword performance joined to campaign and ad group names.
select
    kw.ad_group_id
    || ':'
    || kw.criterion_id
    || ':'
    || cast(kw.report_date as varchar) as keyword_day_key,
    (kw.report_date::timestamp at time zone 'America/New_York') at time zone 'UTC'
        as report_date,
    campaigns.campaign_name,
    ad_groups.ad_group_name,
    kw.keyword_text,
    kw.match_type,
    coalesce(kw.cost_amount, 0) as spend,
    coalesce(kw.impressions, 0) as impressions,
    coalesce(kw.clicks, 0) as clicks,
    coalesce(kw.conversions, 0) as conversions,
    coalesce(kw.conversions_value_amount, 0) as conversion_value
from {{ ref('stg_google_ads__keyword_daily') }} as kw
left join {{ ref('stg_google_ads__ad_groups') }} as ad_groups
    on kw.ad_group_id = ad_groups.ad_group_id
left join {{ ref('stg_google_ads__campaigns') }} as campaigns
    on ad_groups.campaign_id = campaigns.campaign_id
