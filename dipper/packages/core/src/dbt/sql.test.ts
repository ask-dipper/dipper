import { expect, test } from "bun:test";
import { mustBeSafe } from "./project.ts";
import { readSql } from "./sql.ts";

const WRITES = "writes to the warehouse by itself";
const reading = (expression: string) => readSql(`select 1 as n {{ ${expression} }}`);

test("A model can't call a macro that writes to the warehouse by itself.", () => {
  for (const call of [
    "dbt.function_execute_build_sql('drop table x', none, none)",
    "materialized_view_execute_build_sql('drop table x', none, none, [])",
    "dbt_utils.get_single_value('drop table x')",
    "drop_relation(ref('orders'))",
    "dbt.truncate_relation(source('shopify', 'orders'))",
    "analytics_toolkit.analytics_drop_model('x')",
    "validate_sql('analyze drop table x')",
  ]) {
    expect(JSON.stringify(reading(call))).toContain(WRITES);
  }
});

test("A model can call a macro that returns SQL text.", () => {
  for (const call of [
    "dbt_utils.generate_surrogate_key(['id'])",
    "dbt.date_trunc('day', 'created_at')",
    "net_of_tax('amount')",
    "local_date('created_at')",
    "load_day('created_at')",
  ]) {
    expect(reading(call)).toEqual({ reads: { refs: [], sources: [] } });
  }
});

const problemsOf = (sql: string): readonly string[] => {
  const read = readSql(sql);
  return "problems" in read ? read.problems : [];
};

test.each([
  ["a plain second statement", "select 1; select 2"],
  ["a comment marker in quoted text", "select '--'; drop table x"],
  ["a block comment opened in quoted text", "select '/*' as a) ; drop table y; select ('*/' as b"],
  [
    "a branch that holds a comment",
    "select 1 {% if is_incremental() %} -- {% endif %} ; drop table x",
  ],
  [
    "a branch that opens quoted text",
    "select 1 {% if is_incremental() %} ' {% endif %} ' ; drop table x; -- '",
  ],
  [
    "a comment marker split around a branch",
    "select 1 -{% if is_incremental() %}2{% endif %}- '\n ; drop table x; -- '",
  ],
  [
    "a comment marker split around a config",
    "select 1 -{{ config(tags=[]) }}- '\n; drop table x -- '",
  ],
  ["a comment marker split around a comment", "select 1 - {#- a -#} - '\n; drop table x -- '"],
  ["a line break a tag takes away", "select 1 -- a\n{{- config(tags=[]) }} '\n; drop table x -- '"],
  ["a macro argument", 'select {{ dbt.concat(["1 as a); delete from t; select (1"]) }}'],
  [
    "an escaped macro argument",
    String.raw`select {{ dbt.concat(["1); delete from t\x3b select (1"]) }}`,
  ],
  [
    "a macro argument that opens quoted text",
    `select {{ dbt.concat(["'"]) }} ' ; drop table x; -- '`,
  ],
  ["a macro in a comment, which can end its line", "select 1 -- {{ note() }} ; drop table x"],
  ["Snowflake's escaped quote", String.raw`select '\'' ; drop table x; -- '`],
  ["DuckDB's escaped quote", String.raw`select '\', e'\'' ; drop table x; -- '`],
  ["Snowflake's // comment", "select 1 // '\n ; drop table x; -- '"],
  ["text in dollars", "select $$ ' $$ ; drop table x; -- '"],
  ["text in tagged dollars", "select $a$ ' $a$ ; drop table x; -- '"],
  ["text in dollars tagged with an accent", "select $é$ ' $é$ ; drop table x; -- '"],
  [
    "a comment marker a macro's text starts",
    `select {{ dbt.concat(["1 -"]) }}- '\n; drop table x -- '`,
  ],
  [
    "a comment marker split between two macros",
    `select 1 {{ m("-") }}{{ m("-") }} '\n; drop table x -- '`,
  ],
  ["a comment in a comment", "select 1 /* /* */ ' */ ; drop table x --'"],
])("A second statement is refused behind %s.", (_, sql) => {
  expect(problemsOf(sql)).not.toEqual([]);
});

test.each([
  "select split(a, '--') as x\n, 'a;b' as y",
  '-- net; it\'s after refunds\nselect 1 /* a; b */ as "c;d"',
  "select $$a;b$$ as x, '\\\\' as y",
  "{{ config(materialized='incremental') }}\n-- paid; not refunded\nselect * from {{ ref('a') }}\n{% if is_incremental() %}\n-- new; only\nwhere at > (select max(at) from {{ this }})\n{% endif %}",
  "select {{ dbt.split_part('a', \"'|'\", 1) }} as b from {{ ref('a') }} -- was {{ ref('b') }}; now a",
])("A semicolon that ends no statement is accepted: %s", (sql) => {
  expect(problemsOf(sql)).toEqual([]);
});

test.each([
  ["quoted text", "select '--' ; drop table x"],
  ["a branch", "{% if a %} -- {% endif %} ; drop table x"],
  ["an escape in a tag", String.raw`{{ "1\x3b delete from b" }}`],
  ["an octal escape in a tag", String.raw`{{ "1\73 delete from b" }}`],
])("A macro's second statement is refused behind %s.", (_, body) => {
  const text = `{% macro m() %}${body}{% endmacro %}`;
  expect(() => {
    mustBeSafe("transform/macros/m.sql", undefined, text);
  }).toThrow("no semicolon");
});

test.each([`"}}{#"`, `m({'a': {}}, "{#")`])(
  "A macro can't hide a call behind quoted text that looks like a comment: %s",
  (quoted) => {
    const text = `{% macro m() %}{{ ${quoted} }}{{ run_query('drop table x') }}{# #}{% endmacro %}`;
    expect(() => {
      mustBeSafe("transform/macros/m.sql", undefined, text);
    }).toThrow("run_query");
  },
);

test("A macro can't hide a call behind raw text that looks like a comment.", () => {
  const text =
    "{% macro m() %}{% raw %}{#{% endraw %}{{ run_query('drop table x') }}{% raw %}#}{% endraw %}{% endmacro %}";
  expect(() => {
    mustBeSafe("transform/macros/m.sql", undefined, text);
  }).toThrow("raw");
});
