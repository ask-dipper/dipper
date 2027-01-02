{#-
  An ad's actions in a day, split by ``dimensions``, the columns of
  ``insights`` that tell its rows apart. Meta lists the counts and the values
  of the action types apart, each leaving out the types it has none of.
-#}
{% macro meta_ads_actions_by(insights, dimensions) -%}
with actions as (
    select *
    from {{ source('meta_ads_breakdowns', insights ~ '__actions') }}
),

action_values as (
    select *
    from {{ source('meta_ads_breakdowns', insights ~ '__action_values') }}
),

insights as (
    select * from {{ source('meta_ads_breakdowns', insights) }}
),

combined as (
    select
        actions.value as action_quantity,
        action_values.value as action_value_amount,
        coalesce(actions._dlt_parent_id, action_values._dlt_parent_id)
            as parent_id,
        coalesce(actions.action_type, action_values.action_type) as action_type
    from actions
    full outer join action_values
        on
            actions._dlt_parent_id = action_values._dlt_parent_id
            and actions.action_type = action_values.action_type
)

select
    insights.ad_id,
    insights.date_start as report_date,
    {% for dimension in dimensions -%}
    insights.{{ dimension }},
    {% endfor -%}
    combined.action_type,
    combined.action_quantity,
    combined.action_value_amount
from combined
inner join insights
    on combined.parent_id = insights._dlt_id
{%- endmacro %}
