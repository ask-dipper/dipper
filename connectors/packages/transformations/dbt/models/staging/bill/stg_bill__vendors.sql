-- One row per vendor, as last observed.
with source as (
    select * from {{ source('bill', 'vendors') }}
)

select
    source.vendor_id,
    source.archived
from source
