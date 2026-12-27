-- No row key: even identical touches are separate observations.
select
    order_source,
    order_number,
    customer_id,
    purchase_time,
    ad_interaction_time,
    lag_days,
    order_value,
    attribution_model,
    platform,
    category,
    campaign_name,
    campaign_id,
    adset_name,
    adset_id,
    ad_name,
    ad_id,
    transaction_credit,
    revenue_credit,
    _source_file as source_file,
    _loaded_at as loaded_at
from {{ source('northbeam_touchpoints', 'touchpoints') }}
