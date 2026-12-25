-- One row per variant of a Squarespace product as it is now.
with products as (
    select * from {{ source('squarespace', 'products') }}
),

variants as (
    select * from {{ source('squarespace', 'products__variants') }}
)

select
    products.id as product_id,
    variants.id as variant_id,
    variants.sku,
    variants.gtin,
    variants.mpn,
    variants.attributes as variant_attributes,
    variants.pricing__base_price__currency as currency_code,
    variants.pricing__base_price__value as base_price_amount,
    variants.pricing__sale_price__value as sale_price_amount,
    variants.pricing__on_sale as is_on_sale,
    variants.stock__quantity as stock_quantity,
    variants.stock__unlimited as is_stock_unlimited,
    variants.shipping_measurements__weight__value as shipping_weight,
    variants.shipping_measurements__weight__unit as shipping_weight_unit
from variants
inner join products on variants._dlt_parent_id = products._dlt_id
