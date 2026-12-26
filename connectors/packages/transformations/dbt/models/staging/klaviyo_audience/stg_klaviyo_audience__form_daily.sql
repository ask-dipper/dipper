with source as (
    select * from {{ source('klaviyo_audience', 'form_daily') }}
)

select
    source.form_id,
    source.date_day,
    source.viewed_form,
    source.viewed_form_uniques,
    source.submits,
    cast(source.submit_rate as decimal(38, 9)) as submit_rate
from source
