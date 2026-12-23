select
  order_id,
  ordered_at,
  channel,
  amount_cents - refund_cents as net_cents
from {{ ref('stg_orders') }}
