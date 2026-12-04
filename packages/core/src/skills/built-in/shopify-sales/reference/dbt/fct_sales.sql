-- One row per sale or refund line on a non-test order, on the day Shopify's
-- sales agreements date it. The money columns split each line the way Shopify's
-- sales report does, so their daily sums match it. A refund is an item taken
-- back, whether or not it came back: returns, refunds without a return, and
-- cancellations. Like Shopify's report, an item an edit removes lowers gross
-- sales and discounts instead, so an edit that swaps an item leaves refunds
-- alone. Discounts and refunds are positive amounts taken off gross sales; only
-- a line that gives one back, such as an edit's, is negative. Each product line
-- carries the cost Shopify recorded when it sold, if the store had one, and the
-- product and variant names it sold under. Shopify's IDs keep only their number.
with sales as (
    select
        shop_id,
        order_id,
        agreement_id,
        sale_id,
        sale_type,
        action_type,
        line_type,
        signed_quantity as quantity,
        line_item_id,
        total_amount_shop_currency_code as currency_code,
        total_discount_amount_before_taxes_shop_amount
            as discount_before_tax_amount,
        total_amount_shop_amount
        - total_tax_amount_shop_amount as amount_before_tax,
        line_type = 'PRODUCT' and action_type = 'RETURN' as is_refund
    from {{ source('staging', 'stg_shopify_orders__agreement_sales') }}
),

split as (
    select
        *,
        case
            when line_type = 'PRODUCT' and not is_refund
                then amount_before_tax + discount_before_tax_amount
            else 0
        end as gross_sales_amount,
        case
            when line_type = 'PRODUCT' and not is_refund
                then discount_before_tax_amount
            else 0
        end as discounts_amount,
        case
            when is_refund or line_type = 'ADJUSTMENT' then -amount_before_tax
            else 0
        end as refunds_amount,
        case when line_type = 'SHIPPING' then amount_before_tax else 0 end
            as shipping_amount
    from sales
),

orders as (
    select
        shop_id,
        order_id,
        source_name
    from {{ source('staging', 'stg_shopify_orders__orders') }}
    where not is_test
)

select
    regexp_replace(split.sale_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_sale_id,
    regexp_replace(split.shop_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_shop_id,
    regexp_replace(split.order_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_order_id,
    regexp_replace(split.agreement_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_agreement_id,
    agreements.agreement_type,
    agreements.happened_at,
    split.sale_type,
    split.action_type,
    split.line_type,
    split.quantity,
    regexp_replace(split.line_item_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_line_item_id,
    regexp_replace(order_lines.product_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_product_id,
    regexp_replace(order_lines.variant_id, '^gid://shopify/[A-Za-z]+/', '')
        as shopify_variant_id,
    order_lines.sku,
    order_lines.title as product_title,
    order_lines.variant_title,
    orders.source_name as channel,
    split.currency_code,
    split.gross_sales_amount,
    split.discounts_amount,
    split.refunds_amount,
    split.shipping_amount,
    sale_costs.cost_amount,
    split.gross_sales_amount
    - split.discounts_amount
    - split.refunds_amount as net_sales_amount,
    split.gross_sales_amount
    - split.discounts_amount
    - split.refunds_amount
    + split.shipping_amount as net_revenue_amount,
    case
        when
            sale_costs.cost_amount is not null
            then
                split.gross_sales_amount
                - split.discounts_amount
                - split.refunds_amount
        else 0
    end as net_sales_with_cost_amount
from split
inner join
    {{ source('staging', 'stg_shopify_orders__agreements') }} as agreements
    on
        split.shop_id = agreements.shop_id
        and split.order_id = agreements.order_id
        and split.agreement_id = agreements.agreement_id
inner join orders
    on split.shop_id = orders.shop_id and split.order_id = orders.order_id
left join
    {{ source('staging', 'stg_shopify_orders__order_lines') }} as order_lines
    on
        split.shop_id = order_lines.shop_id
        and split.order_id = order_lines.order_id
        and split.line_item_id = order_lines.line_item_id
left join
    {{ source('staging', 'stg_shopify_costs__sale_costs') }} as sale_costs
    on
        split.shop_id = sale_costs.shop_id
        and split.sale_id = sale_costs.sale_id
