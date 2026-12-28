-- One row per Gumroad payout (excluding upcoming unpaid balances).
with source as (
    select * from {{ source('gumroad', 'payouts') }}
)

select
    source.id as payout_id,
    upper(source.currency) as currency_code,
    cast(source.amount as decimal(38, 9)) as payout_amount,
    source.status as payout_status,
    source.payment_processor,
    {{ utc_timestamp('source.created_at') }} as created_at,
    {{ utc_timestamp('source.processed_at') }} as processed_at
from source
