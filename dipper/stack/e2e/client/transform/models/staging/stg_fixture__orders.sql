select cast(order_id as bigint) as order_id, cast(channel as varchar) as channel
from (values (1, 'direct'), (2, 'reseller')) as fixture(order_id, channel)
