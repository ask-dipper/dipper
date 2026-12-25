-- One row per shipment of a Squarespace order.
with orders as (
    select * from {{ source('squarespace', 'orders') }}
),

fulfillments as (
    select * from {{ source('squarespace', 'orders__fulfillments') }}
)

select
    orders.id as order_id,
    fulfillments._dlt_list_idx as fulfillment_position,
    fulfillments.service as service_name,
    fulfillments.carrier_name as tracking_company,
    fulfillments.tracking_number,
    fulfillments.tracking_url,
    {{ utc_timestamp('fulfillments.ship_date') }} as shipped_at
from fulfillments
inner join orders on fulfillments._dlt_parent_id = orders._dlt_id
