-- One row per discount on a whole PayPal POS purchase.
with purchases as (
    select * from {{ source('paypal_pos', 'purchases') }}
),

discounts as (
    select * from {{ source('paypal_pos', 'purchases__discounts') }}
)

select
    purchases.purchase_uuid1 as purchase_id,
    discounts._dlt_list_idx as application_index,
    discounts.name as discount_title,
    discounts.percentage as discount_percentage,
    discounts.quantity as discount_quantity,
    purchases.currency as currency_code,
    {{ minor_units_amount(
        'discounts.value', 'purchases.currency'
    ) }} as discount_amount
from discounts
inner join purchases on discounts._dlt_parent_id = purchases._dlt_id
