with records as (
    select * from {{ source('shopify_discounts', 'discounts__items') }}
)

select
    records.shop_id,
    records.discount_id,
    records.side,
    -- Products and variants each start at zero. The loaded list holds
    -- both, with the items the customer gets before the items they buy.
    cast(
        records._dlt_list_idx - min(records._dlt_list_idx) over (
            partition by records.shop_id, records.discount_id, records.side
        ) as bigint
    ) as item_position,
    records.item_id
from records
