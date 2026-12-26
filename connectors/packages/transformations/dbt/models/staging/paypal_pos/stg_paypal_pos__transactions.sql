-- One row per movement of money in a PayPal POS account.
with transactions as (
    select * from {{ source('paypal_pos', 'transactions') }}
),

-- An account holds one currency, which only its purchases name.
account as (
    select max(currency) as currency_code
    from {{ source('paypal_pos', 'purchases') }}
)

select
    transactions.originating_transaction_uuid as originating_id,
    transactions.originator_transaction_type as transaction_type,
    account.currency_code,
    {{ minor_units_amount(
        'transactions.amount', 'account.currency_code'
    ) }} as transaction_amount,
    {{ utc_timestamp('transactions.timestamp') }} as transacted_at
from transactions
cross join account
