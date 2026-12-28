-- One row per Patreon pledge event, priced in the patron's own currency.
with source as (
    select * from {{ source('patreon', 'pledge_events') }}
)

select
    source.id as pledge_event_id,
    source.campaign_id,
    source.member_id,
    source.type as event_type,
    upper(source.currency_code) as currency_code,
    {{ minor_units_amount(
        'source.amount_cents', 'upper(source.currency_code)'
    ) }} as event_amount,
    source.payment_status,
    source.pledge_payment_status,
    source.tier_id,
    source.tier_title,
    {{ utc_timestamp('source.date') }} as occurred_at
from source
