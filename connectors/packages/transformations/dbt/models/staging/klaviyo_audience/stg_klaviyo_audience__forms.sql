with source as (
    select * from {{ source('klaviyo_audience', 'forms') }}
)

select
    source.id as form_id,
    source.name as form_name,
    source.status
from source
