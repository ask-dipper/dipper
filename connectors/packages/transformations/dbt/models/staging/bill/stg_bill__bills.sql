-- One row per accounts payable bill, as last observed.
with source as (
    select * from {{ source('bill', 'bills') }}
)

select
    source.bill_id,
    source.vendor_id,
    source.due_date,
    source.amount
from source
