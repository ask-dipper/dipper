-- One row per note the merchant wrote on a Squarespace order.
with orders as (
    select * from {{ source('squarespace', 'orders') }}
),

notes as (
    select * from {{ source('squarespace', 'orders__internal_notes') }}
)

select
    orders.id as order_id,
    notes._dlt_list_idx as note_position,
    notes.content as note
from notes
inner join orders on notes._dlt_parent_id = orders._dlt_id
