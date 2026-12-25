-- One row per answer a shopper gave in the checkout form.
with orders as (
    select * from {{ source('squarespace', 'orders') }}
),

answers as (
    select * from {{ source('squarespace', 'orders__form_submission') }}
)

select
    orders.id as order_id,
    answers._dlt_list_idx as attribute_position,
    answers.label as attribute_key,
    answers.value as attribute_value
from answers
inner join orders on answers._dlt_parent_id = orders._dlt_id
