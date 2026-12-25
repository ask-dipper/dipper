-- One row per contact of the site as it is now: a customer, subscriber or
-- donor.
with source as (
    select * from {{ source('squarespace', 'contacts') }}
)

select
    source.id as customer_id,
    source.first_name,
    source.last_name,
    source.locale,
    source.default_shipping_address__id as default_address_id,
    source.primary_email__email as email_address,
    source.primary_email__accepts_marketing__accepts_marketing
        as is_email_marketing_accepted,
    {{ utc_timestamp('source.created_on') }} as created_at,
    {{ utc_timestamp('source.primary_email__accepts_marketing__joined_on') }}
        as email_marketing_joined_at,
    {{ utc_timestamp('source.primary_email__accepts_marketing__left_on') }}
        as email_marketing_left_at
from source
