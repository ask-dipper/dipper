-- One row per physical or service product variant with its stock as it is now.
with source as (
    select * from {{ source('squarespace', 'inventory') }}
)

select
    source.variant_id,
    source.sku,
    source.descriptor as variant_descriptor,
    source.is_unlimited as is_stock_unlimited,
    source.quantity as available_quantity
from source
