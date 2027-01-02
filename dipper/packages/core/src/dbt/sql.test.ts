import { expect, test } from "bun:test";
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

test("A second statement can't hide in what the warehouse doesn't read as quoted text or a comment.", () => {
  const missed = [
    "select '--' as a; drop table x",
    "select '/*' as a; drop table x; select '*/'",
    "select 1 /{# #}* ' */ ; drop table x; select $$'$$",
    "select 1 -{##}- '\n ; drop table x; select $$'$$",
    "select 1 -{{ config(materialized='view') }}- '\n ; drop table x; select $$'$$",
    "select 1 --\n{%- set a = 1 -%}\n '\n ; drop table x; select $$'$$",
    "select 1 {% if is_incremental() %}--{% endif %}; drop table x",
    "select 1 {% if is_incremental() %}'{% endif %} ; drop table x; select $$'$$",
    `select '{{ quote() }}; drop table x; select ''`,
    `select '{{ quote("'") }}; drop table x; select '`,
    // Snowflake reads \' as a quote in the text, $$ as a quote, and // as a comment.
    String.raw`select '\'' ; drop table x; select $$'$$`,
    String.raw`select '\' , ' ; drop table x; select $$'$$`,
    "select $$ ' $$ ; drop table x; select $$'$$",
    "select 1 // '\n ; drop table x; select $$'$$",
    // DuckDB reads a comment inside a comment, and ends a line at a carriage return.
    "select 1 /* /* */ ' */ ; drop table x; select $$'$$",
    "select 1 -- a\r; drop table x",
  ].filter((sql) => "reads" in readSql(sql));
  expect(missed).toEqual([]);
});

test("A semicolon in quoted text or a comment ends no statement.", () => {
  const refused = [
    "select split(tags, ';') as tag -- first; then the rest\nfrom {{ ref('orders') }}",
    "select 'it''s -- here; not a comment' as a /* one; two */",
    String.raw`select regexp_replace(url, '\\', ';') as a, 'https://x.com/;' as b`,
    `select "a;b" from {{ ref('orders') }} {% if is_incremental() %}where a > 1{% endif %} -- new; only`,
    "select '{{ ref('orders') }}; {{ this }}' as a, ';' as b from {{ quote('a') }}",
    "select total // 2 as half from {{ ref('orders') }}",
  ].filter((sql) => "problems" in readSql(sql));
  expect(refused).toEqual([]);
});
