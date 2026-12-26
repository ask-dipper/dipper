-- Rank before excluding ties: never fall back to a superseded version.
with versions as (
    select
        *,
        max(_updated_at) over (partition by message_id) as newest,
        count(*) over (partition by message_id, _updated_at) as copies
    from {{ source('postscript_prequel', 'fct_messages') }}
)

select
    message_id,
    direction,
    shop_id,
    subscriber_id,
    {{ utc_timestamp('created_at') }} as created_at,
    {{ utc_timestamp('_updated_at') }} as updated_at
from versions
where _updated_at = newest and copies = 1
