{% test prequel_unambiguous(model, versions, identity) %}
-- Return counts only, not subscriber IDs or private fields.
select count(*) as conflicting_versions
from {{ versions }}
group by {{ identity }}, _updated_at
having count(*) > 1
{% endtest %}
