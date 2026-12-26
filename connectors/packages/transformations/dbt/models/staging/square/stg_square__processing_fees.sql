-- One row per fee Square charged on a payment or gave back with a refund.
with payment_fees as (
    select
        payments.id as payment_id,
        cast(null as {{ dbt.type_string() }}) as refund_id,
        fees.*
    from {{ source('square', 'payments__processing_fee') }} as fees
    inner join {{ source('square', 'payments') }} as payments
        on fees._dlt_parent_id = payments._dlt_id
),

refund_fees as (
    select
        refunds.payment_id,
        refunds.id as refund_id,
        fees.*
    from {{ source('square', 'refunds__processing_fee') }} as fees
    inner join {{ source('square', 'refunds') }} as refunds
        on fees._dlt_parent_id = refunds._dlt_id
),

fees as (
    select * from payment_fees
    union all
    select * from refund_fees
)

select
    fees._dlt_id as processing_fee_id,
    fees.payment_id,
    fees.refund_id,
    fees.type as fee_type,
    fees.amount_money__currency as currency_code,
    {{ minor_units_amount(
        'fees.amount_money__amount', 'fees.amount_money__currency'
    ) }} as fee_amount,
    {{ utc_timestamp('fees.effective_at') }} as effective_at
from fees
