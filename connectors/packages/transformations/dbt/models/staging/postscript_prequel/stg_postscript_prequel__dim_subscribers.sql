-- Rank before excluding ties: never fall back to a superseded version.
with versions as (
    select
        *,
        max(_updated_at) over (partition by subscriber_id) as newest,
        count(*) over (partition by subscriber_id, _updated_at) as copies
    from {{ source('postscript_prequel', 'dim_subscribers') }}
)

select
    subscriber_id,
    postscript_subscriber_id,
    raw_subscriber_id,
    customer_id,
    shop_id,
    do_not_send,
    {{ utc_timestamp('do_not_send_at') }} as do_not_send_at,
    do_not_send_reason,
    is_international,
    transactional_only,
    current_opt_in_source,
    first_opt_in_source,
    first_opt_in_source_detail,
    phone_number,
    email,
    tags,
    {{ utc_timestamp('created_at') }} as created_at,
    {{ utc_timestamp('_updated_at') }} as updated_at
from versions
where _updated_at = newest and copies = 1
