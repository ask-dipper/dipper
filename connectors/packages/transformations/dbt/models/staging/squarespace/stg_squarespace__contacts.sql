-- One row per contact of the site as it is now: customer, subscriber or donor.
with source as (
    select * from {{ source('squarespace', 'contacts') }}
)

select
    source.id as contact_id,
    source.first_name,
    source.last_name,
    source.primary_email__email as email,
    source.locale,
    source.primary_email__accepts_marketing__accepts_marketing
        as accepts_marketing,
    source.default_shipping_address__address__city as shipping_city,
    source.default_shipping_address__address__region as shipping_state,
    source.default_shipping_address__address__postal_code
        as shipping_postal_code,
    source.default_shipping_address__address__country_code
        as shipping_country_code,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.primary_email__accepts_marketing__joined_on') }}
        as marketing_joined_at,
    {{ utc_timestamp('source.primary_email__accepts_marketing__left_on') }}
        as marketing_left_at
from source
