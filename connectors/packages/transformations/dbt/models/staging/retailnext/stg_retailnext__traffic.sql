-- Store-local dates and UTC instants serve different reporting needs.
with source as (
    select * from {{ source('retailnext', 'traffic') }}
)

select
    source.store_uuid,
    {{ utc_timestamp('source.interval_start') }} as interval_start,
    {{ utc_timestamp('source.interval_end') }} as interval_end,
    source.business_date,
    source.time_zone,
    source.store_id,
    source.store_name,
    source.first_traffic_date,
    source.traffic_in,
    source.traffic_in_validity,
    source.traffic_out,
    source.traffic_out_validity
from source
