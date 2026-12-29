-- Before worksheet selection, each document had at most one imported sheet.
with source as (
    select * from {{ source('bill', 'worksheet_rows') }}
)

select
    source.document_id,
    source.bill_id,
    source.vendor_id,
    {{ utc_timestamp('source.bill_updated_at') }} as bill_updated_at,
    coalesce(source.worksheet_index, 1) as worksheet_index,
    source.row_number,
    source.cells_json
from source
