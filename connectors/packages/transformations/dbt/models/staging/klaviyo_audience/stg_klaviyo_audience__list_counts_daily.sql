with source as (
    select * from {{ source('klaviyo_audience', 'list_counts_daily') }}
)

select
    source.list_id,
    source.date_day,
    {{ utc_timestamp('source.observed_at') }} as observed_at,
    source.list_name,
    source.profile_count
from source
