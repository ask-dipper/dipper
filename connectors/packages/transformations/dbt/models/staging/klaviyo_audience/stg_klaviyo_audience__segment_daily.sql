with source as (
    select * from {{ source('klaviyo_audience', 'segment_daily') }}
)

select
    source.segment_id,
    source.date_day,
    source.total_members,
    source.members_added,
    source.members_removed,
    source.net_members_changed
from source
