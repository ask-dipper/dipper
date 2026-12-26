-- One row per image of a Squarespace product as it is now.
with products as (
    select * from {{ source('squarespace', 'products') }}
),

images as (
    select * from {{ source('squarespace', 'products__images') }}
)

select
    products.id as product_id,
    images.id as media_id,
    images.order_index as media_position,
    images.alt_text,
    images.url as source_url,
    -- Squarespace resizes an image to the width its address asks for.
    images.url || '?format=100w' as preview_image_url
from images
inner join products on images._dlt_parent_id = products._dlt_id
