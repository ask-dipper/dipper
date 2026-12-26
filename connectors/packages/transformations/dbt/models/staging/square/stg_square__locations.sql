-- One row per Square location, active or not.
with source as (
    select * from {{ source('square', 'locations') }}
)

select
    source.id as location_id,
    source.name as location_name,
    source.type as location_type,
    source.status as location_status,
    source.timezone as time_zone,
    source.currency as currency_code,
    {{ utc_timestamp('source.created_at') }} as created_at
from source
