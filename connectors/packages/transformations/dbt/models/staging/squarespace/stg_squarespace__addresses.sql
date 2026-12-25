-- One row per contact with a default shipping address.
with source as (
    select * from {{ source('squarespace', 'contacts') }}
)

select
    source.id as customer_id,
    source.default_shipping_address__id as address_id,
    source.default_shipping_address__address__first_name as first_name,
    source.default_shipping_address__address__last_name as last_name,
    source.default_shipping_address__address__phone_number as phone_number,
    source.default_shipping_address__address__line1 as address_line_1,
    source.default_shipping_address__address__line2 as address_line_2,
    source.default_shipping_address__address__postal_code as postal_code,
    source.default_shipping_address__address__city as city,
    source.default_shipping_address__address__region as province_name,
    source.default_shipping_address__address__country_code as country_code
from source
where source.default_shipping_address__id is not null
