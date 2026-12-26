-- Rank before excluding ties: never fall back to a superseded version.
with versions as (
    select
        *,
        max(_updated_at) over (partition by platform_action_id) as newest,
        count(*) over (partition by platform_action_id, _updated_at) as copies
    from {{ source('postscript_prequel', 'fct_platform_actions') }}
)

select
    platform_action_id,
    platform_action_detail_id,
    action_type,
    subscriber_id,
    message_id,
    shop_id,
    {{ utc_timestamp('action_performed_at') }} as action_performed_at,
    {{ utc_timestamp('_updated_at') }} as updated_at
from versions
where _updated_at = newest and copies = 1
