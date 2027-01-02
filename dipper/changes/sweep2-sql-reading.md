- Dipper now refuses a drafted macro with `{{`, `{%` or `{#` inside a `{% raw %}` block, which could
  hide a second SQL statement from its checks. Upgrade step: none.
- Lineage and the checks before a source or table is removed now see a model or source that dbt
  follows from an SQL comment, such as `-- depends_on: {{ ref('fct_orders') }}`, as `dbt.remove`
  does. Upgrade step: none.
