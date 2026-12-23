-- Daily executive blended scorecard across Shopify revenue/orders, Paid Ads, Sessions, and Loop.
with sales_daily as (
    select
        ((happened_at at time zone 'UTC') at time zone 'America/New_York')::date as day_date,
        sum(net_revenue_amount) as net_revenue,
        sum(gross_sales_amount) as gross_sales,
        sum(net_sales_with_cost_amount - coalesce(cost_amount, 0)) as gross_profit
    from {{ ref('fct_sales') }}
    group by 1
),

orders_daily as (
    select
        ((ordered_at at time zone 'UTC') at time zone 'America/New_York')::date as day_date,
        count(*) filter (where not is_cancelled) as orders_count,
        count(*) filter (where not is_cancelled and customer_order_number = 1)
            as new_customer_orders,
        count(*) filter (where not is_cancelled and customer_order_number > 1)
            as repeat_customer_orders,
        coalesce(
            sum(net_revenue_amount) filter (where not is_cancelled and customer_order_number = 1),
            0
        ) as new_customer_revenue
    from {{ ref('fct_orders') }}
    group by 1
),

sessions_daily as (
    select
        day as day_date,
        sum(sessions) as sessions
    from {{ ref('fct_sessions') }}
    group by 1
),

ads_daily as (
    select
        report_day as day_date,
        sum(spend) as total_ad_spend,
        sum(case when platform = 'Meta' then spend else 0 end) as meta_spend,
        sum(case when platform = 'Google' then spend else 0 end) as google_spend,
        sum(case when platform = 'TikTok' then spend else 0 end) as tiktok_spend,
        sum(conversion_value) as platform_attributed_revenue
    from {{ ref('fct_paid_ads_daily') }}
    group by 1
),

returns_daily as (
    select
        ((created_at at time zone 'UTC') at time zone 'America/New_York')::date as day_date,
        count(*) as return_count,
        sum(refund_amount) as refund_amount,
        sum(retained_revenue_amount) as retained_revenue
    from {{ ref('fct_loop_returns') }}
    group by 1
),

calendar as (
    select day_date from sales_daily
    union
    select day_date from ads_daily
    union
    select day_date from sessions_daily
)

select
    (calendar.day_date::timestamp at time zone 'America/New_York') at time zone 'UTC' as day,
    calendar.day_date,
    coalesce(sales_daily.net_revenue, 0) as net_revenue,
    coalesce(sales_daily.gross_sales, 0) as gross_sales,
    coalesce(sales_daily.gross_profit, 0) as gross_profit,
    coalesce(orders_daily.orders_count, 0) as orders_count,
    coalesce(orders_daily.new_customer_orders, 0) as new_customer_orders,
    coalesce(orders_daily.repeat_customer_orders, 0) as repeat_customer_orders,
    coalesce(orders_daily.new_customer_revenue, 0) as new_customer_revenue,
    coalesce(sessions_daily.sessions, 0) as sessions,
    coalesce(ads_daily.total_ad_spend, 0) as total_ad_spend,
    coalesce(ads_daily.meta_spend, 0) as meta_spend,
    coalesce(ads_daily.google_spend, 0) as google_spend,
    coalesce(ads_daily.tiktok_spend, 0) as tiktok_spend,
    coalesce(ads_daily.platform_attributed_revenue, 0) as platform_attributed_revenue,
    coalesce(returns_daily.return_count, 0) as return_count,
    coalesce(returns_daily.refund_amount, 0) as refund_amount,
    coalesce(returns_daily.retained_revenue, 0) as retained_revenue
from calendar
left join sales_daily on calendar.day_date = sales_daily.day_date
left join orders_daily on calendar.day_date = orders_daily.day_date
left join sessions_daily on calendar.day_date = sessions_daily.day_date
left join ads_daily on calendar.day_date = ads_daily.day_date
left join returns_daily on calendar.day_date = returns_daily.day_date
