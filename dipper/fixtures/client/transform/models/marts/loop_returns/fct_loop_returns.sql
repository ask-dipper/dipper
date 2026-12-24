-- One row per Loop Returns header joined to its originating Shopify order.
with returns as (
    select
        shop_id,
        return_id,
        regexp_replace(order_id, '^gid://shopify/[A-Za-z]+/', '') as shopify_order_id,
        return_state,
        created_at,
        updated_at,
        currency_code,
        coalesce(return_total_amount, 0) as return_total_amount,
        coalesce(refund_amount, 0) as refund_amount,
        coalesce(handling_fee_amount, 0) as handling_fee_amount,
        coalesce(gift_card_amount, 0) as gift_card_amount,
        coalesce(exchange_total_amount, 0) as exchange_total_amount,
        coalesce(upsell_amount, 0) as upsell_amount
    from {{ ref('stg_loop_returns__headers') }}
)

select
    returns.shop_id,
    returns.return_id,
    returns.shopify_order_id,
    returns.return_state,
    returns.created_at,
    returns.updated_at,
    returns.currency_code,
    case
        when returns.exchange_total_amount > 0 then 'exchange'
        when returns.gift_card_amount > 0 then 'gift_card'
        else 'refund'
    end as return_outcome,
    orders.channel as sales_channel,
    coalesce(orders.customer_order_number = 1, false) as is_first_order,
    date_diff('day', orders.ordered_at, returns.created_at) as days_since_order,
    returns.return_total_amount,
    returns.refund_amount,
    returns.handling_fee_amount,
    returns.gift_card_amount,
    returns.exchange_total_amount,
    returns.upsell_amount,
    returns.exchange_total_amount
    + returns.gift_card_amount
    + returns.upsell_amount as retained_revenue_amount
from returns
left join {{ ref('fct_orders') }} as orders
    on returns.shopify_order_id = orders.shopify_order_id
