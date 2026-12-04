{{ config(enabled='shopify_orders' in env_var('ANALYTICS_ENABLED_SOURCES').split(',')) }}

select order_id, order_date
from {{ ref('stg_shopify_orders__orders') }}
