-- One row per final bill document, as last observed.
with source as (
    select * from {{ source('bill', 'attachments') }}
)

select
    source.document_id,
    source.bill_id,
    source.vendor_id,
    {{ utc_timestamp('source.bill_updated_at') }} as bill_updated_at,
    source.is_xlsx,
    source.imported_rows
from source
