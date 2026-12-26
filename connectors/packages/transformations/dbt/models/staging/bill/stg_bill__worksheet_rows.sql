-- One row per nonempty worksheet position in each document.
with source as (
    select * from {{ source('bill', 'worksheet_rows') }}
)

select
    source.document_id,
    source.bill_id,
    source.vendor_id,
    {{ utc_timestamp('source.bill_updated_at') }} as bill_updated_at,
    source.row_number,
    source.cells_json
from source
