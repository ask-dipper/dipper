-- Rank before excluding ties: never fall back to a superseded version.
with versions as (
    select
        *,
        max(_updated_at) over (partition by message_id) as newest,
        count(*) over (partition by message_id, _updated_at) as copies
    from {{ source('postscript_prequel', 'dim_messages') }}
)

select
    message_id,
    shop_id,
    postscript_message_id,
    direction,
    message_service,
    {{ utc_timestamp('failed_at') }} as failed_at,
    failed,
    type_id,
    type,
    type_name,
    text,
    media_url,
    {{ utc_timestamp('_updated_at') }} as updated_at
from versions
where _updated_at = newest and copies = 1
