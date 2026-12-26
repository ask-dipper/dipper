-- One row per item the Square seller lists now.
with source as (
    select * from {{ source('square', 'items') }}
)

select
    source.id as product_id,
    source.item_data__name as title,
    source.item_data__product_type as product_type,
    source.item_data__is_archived as is_archived,
    {{ utc_timestamp('source.updated_at') }} as updated_at
from source
