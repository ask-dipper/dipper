-- One row per variation of an item the Square seller lists now.
with items as (
    select * from {{ source('square', 'items') }}
),

variations as (
    select * from {{ source('square', 'items__variations') }}
)

select
    variations.id as variant_id,
    items.id as product_id,
    variations.item_variation_data__name as variant_title,
    variations.item_variation_data__sku as sku,
    variations.item_variation_data__upc as barcode,
    variations.item_variation_data__price_money__currency as currency_code,
    {{ minor_units_amount(
        'variations.item_variation_data__price_money__amount',
        'variations.item_variation_data__price_money__currency'
    ) }} as price_amount
from variations
inner join items on variations._dlt_parent_id = items._dlt_id
