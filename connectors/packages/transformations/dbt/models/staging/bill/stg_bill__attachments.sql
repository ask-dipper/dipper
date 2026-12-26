-- One row per final bill document, as last observed.
with source as (
    select * from {{ source('bill', 'attachments') }}
)

select
    source.document_id,
    source.bill_id,
    source.vendor_id,
    source.is_xlsx,
    source.imported_rows
from source
