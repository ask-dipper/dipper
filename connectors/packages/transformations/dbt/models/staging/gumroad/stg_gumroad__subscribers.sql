-- One row per Gumroad membership subscription across every product.
with source as (
    select * from {{ source('gumroad', 'subscribers') }}
)

select
    source.id as subscriber_id,
    source.product_id,
    source.product_name,
    source.user_id,
    source.user_email,
    source.email,
    source.status as subscription_status,
    source.recurrence,
    source.charge_occurrence_count,
    source.purchase_ids,
    {{ utc_timestamp('source.created_at') }} as created_at,
    {{ utc_timestamp('source.user_requested_cancellation_at') }}
        as cancellation_requested_at,
    {{ utc_timestamp('source.cancelled_at') }} as cancelled_at,
    {{ utc_timestamp('source.ended_at') }} as ended_at,
    {{ utc_timestamp('source.failed_at') }} as failed_at,
    {{ utc_timestamp('source.free_trial_ends_at') }} as free_trial_ends_at
from source
