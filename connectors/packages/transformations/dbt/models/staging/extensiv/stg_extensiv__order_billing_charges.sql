with billing as (
    {{ union_connections('extensiv', 'order_billing') }}
),

details as (
    {{ union_connections('extensiv', 'order_billing__charges') }}
),

-- Older rows may never be read again. Split the product into whole and
-- fractional parts so no intermediate needs more than nine decimal places.
parts as (
    select
        *,
        trunc(charge_per_unit) as whole_rate,
        trunc(num_units) as whole_units,
        charge_per_unit - trunc(charge_per_unit) as fractional_rate,
        num_units - trunc(num_units) as fractional_units,
        count(*) over (
            partition by connection, _dlt_parent_id, charge_index
        ) as detail_count
    from details
),

charges as (
    select
        *,
        fractional_rate * cast(fractional_units * 1000000000 as decimal(9, 0))
            as fractional_nanos
    from parts
)

select
    billing.connection,
    billing.read_only__order_id as order_id,
    billing.invoice_number,
    charges.charge_index,
    charges.detail_index,
    charges.charge_type,
    charges.subtotal,
    charges.sku,
    charges.charge_per_unit,
    charges.num_units,
    cast(
        case
            when charges.charge_amount is not null then charges.charge_amount
            when charges.charge_per_unit is null
                then
                    case when charges.detail_count = 1 then charges.subtotal end
            when charges.num_units is null then charges.charge_per_unit
            -- A fractional billionth cannot be represented exactly.
            when charges.fractional_nanos = trunc(charges.fractional_nanos)
                then
                    charges.whole_rate * charges.num_units
                    + charges.fractional_rate * charges.whole_units
                    + cast(charges.fractional_nanos as decimal(9, 0))
                    * 0.000000001
        end as decimal(38, 9)
    ) as charge_amount,
    charges.warehouse_transaction_price_calc_id,
    charges.charge_label
from charges
inner join billing
    on
        charges.connection = billing.connection
        and charges._dlt_parent_id = billing._dlt_id
