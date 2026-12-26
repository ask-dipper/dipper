-- One row per item line of a PayPal POS purchase.
with purchases as (
    select * from {{ source('paypal_pos', 'purchases') }}
),

products as (
    select * from {{ source('paypal_pos', 'purchases__products') }}
)

select
    purchases.purchase_uuid1 as purchase_id,
    products._dlt_list_idx as line_index,
    products.type as line_item_type,
    products.product_uuid as product_id,
    products.variant_uuid as variant_id,
    products.sku,
    products.barcode,
    products.name as title,
    products.variant_name as variant_title,
    products.quantity as purchase_line_quantity,
    products.unit_name,
    products.vat_percentage as tax_rate_percentage,
    purchases.currency as currency_code,
    {{ minor_units_amount(
        'products.unit_price', 'purchases.currency'
    ) }} as unit_price_amount,
    {{ minor_units_amount(
        'products.discount_value', 'purchases.currency'
    ) }} as discount_amount,
    {{ minor_units_amount(
        'products.row_taxable_amount', 'purchases.currency'
    ) }} as taxable_amount
from products
inner join purchases on products._dlt_parent_id = purchases._dlt_id
