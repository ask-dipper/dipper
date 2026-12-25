-- One row per store page of the site as it is now.
with source as (
    select * from {{ source('squarespace', 'store_pages') }}
)

select
    source.id as store_page_id,
    source.title as page_title,
    source.url_slug,
    source.is_enabled
from source
