select
  order_id,
  ordered_at,
  channel,
  amount_cents,
  refund_cents
from lake.raw.orders
