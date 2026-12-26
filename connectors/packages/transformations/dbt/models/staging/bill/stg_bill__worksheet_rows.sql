-- One row per nonempty worksheet position in each document.
with source as (
    select * from {{ source('bill', 'worksheet_rows') }}
)

select
    source.document_id,
    source.bill_id,
    source.vendor_id,
    source.row_number,
    source.cells_json
from source
