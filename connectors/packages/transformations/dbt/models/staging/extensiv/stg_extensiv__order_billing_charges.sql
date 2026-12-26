with billing as (
    {{ union_connections('extensiv', 'order_billing') }}
),

charges as (
    {{ union_connections('extensiv', 'order_billing__charges') }}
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
    charges.charge_amount,
    charges.warehouse_transaction_price_calc_id,
    charges.charge_label
from charges
inner join billing
    on
        charges.connection = billing.connection
        and charges._dlt_parent_id = billing._dlt_id
