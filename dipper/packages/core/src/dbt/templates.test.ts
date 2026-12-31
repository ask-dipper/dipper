import { expect, test } from "bun:test";
import { readsOf } from "../marts/feeds.ts";
import { readSql } from "./sql.ts";

test("Nested macro arguments keep literal dependencies in both branches", () => {
  expect(
    readSql(`
    select {{ dbt_utils.generate_surrogate_key(['cast(id as ' ~ dbt.type_string() ~ ')', 'day']) }},
      {{ display(value=local_day(ref('package', 'events'), source('web', 'views'))) }}
    {% if target.type == 'snowflake' %}
      from {{ ref('orders') }}
    {% elif target.name != 'dev' %}
      from {{ ref('archive_' ~ 'orders') }}
    {% else %}
      from {{ ref('events') }}
    {% endif %}
  `),
  ).toEqual({ reads: { refs: ["events", "orders", "archive_orders"], sources: ["web.views"] } });
});

test("Published lineage sees the same literal name pieces as the draft", () => {
  const sql =
    "select * from {{ ref ('pkg', 'old_' ~ 'orders') }} join {{ source('web', 'page_' ~ 'views') }}";
  expect(readsOf(sql)).toEqual({ models: ["old_orders"], sources: ["web.page_views"] });
});

test("Bounded loops, scalar locals and display filters leave the original SQL to dbt", () => {
  expect(
    readSql(`
    {%- set since = '2020-01-01' -%}
    {% set fields = ['sales', 'units'] %}
    select {% for field in fields %}
      sum({{ field | lower }}) as total_{{ field }}{% if not loop.last %},{% endif %}
    {% endfor %}
    from {{ ref('orders') }} where day >= '{{ since }}'
  `),
  ).toEqual({ reads: { refs: ["orders"], sources: [] } });
});

test("Literal rows expose only their own fields, tuple bindings and loop indexes", () => {
  const sql = `
    {% set rules = [{'label': 'First, retail', 'scope': 'shop', 'rank': 1}, {'label': 'Other', 'scope': 'all', 'rank': 2}] %}
    select {% for rule in rules %}
      {% if rule.scope == 'shop' %} {{ rule.rank }} {% else %} '{{ rule.label }}' {% endif %} as flag_{{ loop.index0 }},
    {% endfor %}
    {% for label, field in [('qty','units'), ('cost','amount')] %} {{ field }} as {{ label }}, {% endfor %}
    {% for day in ['2024-01-01'] %} '{{ day }}' as start_day, {% endfor %}
    {% for n in range(1, 13) %} {{ n }} as month_{{ loop.index }}{% if not loop.last %},{% endif %}{% endfor %}
    from {{ ref('months') }}`;
  expect(readSql(sql)).toEqual({ reads: { refs: ["months"], sources: [] } });
});

test("Local date SQL, numeric settings and checked macro assignments retain dependencies", () => {
  expect(
    readSql(`
    {% set start = "date '2024-01-01'" %}
    {% set cutoff = "cast('2024-02-01' as date)" %}
    {% set d = last_date(ref('calendar')) %}
    {% set days = var('window', 7) | int %}
    select {{ d }}, {{ start }}, {{ cutoff }}, {{ dbt.dateadd('day', -days, 'created_at') }}
  `),
  ).toEqual({ reads: { refs: ["calendar"], sources: [] } });
});

test("Templates cannot turn literal data into arbitrary objects or calls", () => {
  for (const fragment of [
    "{% set x = client_macro() %}{{ x() }}",
    "{% set x = client_macro() %}{{ other(x.method()) }}",
    "{% for x in ['a'] %}{{ x.upper() }}{% endfor %}",
    "{% set x = adapter.quote('x') %}{{ x }}",
    "{% set x = var('key') %}{{ x }}",
    "{% set x = config(materialized='table') %}{{ x }}",
    "{% set x = run_query('select 1') %}{{ x }}",
    "{% set x = 'abc --' %}{{ x }}",
    "{% set x = 'abc\\\\x3b' %}{{ x }}",
    "{% set x = ['a', env_var('x')] %}1",
    "{% for a,b in [('x','y'), ('z',)] %}1{% endfor %}",
    "{% for a,b in [('x',run_query('x'))] %}1{% endfor %}",
    "{% for r in [{'x': 1}] %}{{ r.y }}{% endfor %}",
    "{% for r in [{'x': 1},{'y': 2}] %}{{ r.x }}{% endfor %}",
    "{% for r in [{'items': 1}] %}{{ r.items }}{% endfor %}",
    "{% for r in [{'x':1}] %}{{ r.__class__ }}{% endfor %}",
    "{% for r in range(2) %}{{ loop.index }}{% endfor %}{{ loop.index }}",
    "{{ dbt.dateadd('day', -unknown, 'created_at') }}",
  ]) {
    expect(readSql(`select ${fragment}`)).toHaveProperty("problems");
  }
});

test("Semicolons in the fixed header aren't in conditional SQL", () => {
  expect(
    readSql(`{{ config(materialized='view') }}
    {% set today = "convert_timezone('Etc/UTC', current_timestamp())::date" %}
    -- Calendar dates; never timestamps.
    select {{ today }}, {% for n in range(1) %} {{ n }} {% endfor %}`),
  ).toEqual({ reads: { refs: [], sources: [] } });
});

test("Conditions cannot hide the statement type or a statement terminator", () => {
  expect(
    readSql("{% if target.name == 'dev' %}select 1{% else %}delete from orders{% endif %}"),
  ).toHaveProperty("problems");
  expect(
    readSql("select 1 {% if target.name == 'dev' %}--{% endif %}; delete from orders"),
  ).toHaveProperty("problems");
});

test("Every branch and level still checks calls, config, dependencies, scope and limits", () => {
  for (const expr of [
    "outer(var('untrusted'))",
    "outer(run_query('x'))",
    "outer(env_var('X'))",
    "outer(dbt.drop_relation(this))",
    "outer(adapter.quote('x'))",
    "outer(config(pre_hook='x'))",
    "outer(context.get('x'))",
    "outer('a' ~ dbt_utils.get_single_value('x'))",
    "ref('base', env_var('X'))",
    String.raw`ref('prefix_' ~ 'bad\tname')`,
    "config(tags=[some_macro()])",
    "outer('x' ~ ';')",
    "outer(ref('a' ~ unknown))",
    `${"outer(".repeat(1000)}'x'${")".repeat(1000)}`,
  ]) {
    expect(readSql(`select {{ ${expr} }}`)).toHaveProperty("problems");
  }
  for (const fragment of [
    "{% if target.name == 'prod' %}{{ run_query('x') }}{% endif %}",
    "{% if env_var('X') %}1{% endif %}",
    "{% if loop.last %}1{% endif %}",
    "{% set x = adapter %}{{ x }}",
    "{% set x = 'x; drop table y' %}{{ x }}",
    "{% set x = 'a' %}{{ x | attr('x') }}",
    "{% set x = 'a' %}{{ ref(x) }}",
    `{% for x in [${Array(101).fill("1").join(",")}] %}{{ x }}{% endfor %}`,
    "{% for x in range(101) %}1{% endfor %}",
    "{% for x in range(0, 999999999999999999999) %}1{% endfor %}",
    "{% for x in range(3,1) %}1{% endfor %}",
    "{% for x in ['a'] %}1{% endfor %}{{ x }}",
    "{% for x in ['a'] %}{% for y in ['b'] %}1{% endfor %}{% endfor %}",
    "{% for x in ['a'] %}1{% endif %}",
    "{% set x %}1{% endset %}",
    "{% if is_incremental() %}1{% else %}2{% else %}3{% endif %}",
  ]) {
    expect(readSql(`select ${fragment}`)).toHaveProperty("problems");
  }
});
