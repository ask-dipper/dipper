{% if 'shopify_orders' in env_var('ANALYTICS_ENABLED_SOURCES').split(',') %}
select order_id, order_date
from {{ ref('stg_shopify_orders__orders') }}
{% else %}
-- The Petstore path checks the entire Cube model before Shopify is connected.
select cast(order_id as varchar) as order_id, cast(null as date) as order_date
from {{ ref('stg_fixture__orders') }}
where false
{% endif %}
