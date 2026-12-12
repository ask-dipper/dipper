import { describe, expect, it } from "bun:test";
import { readSql } from "./sql.ts";

describe("readSql", () => {
  it("reads the models and sources a select names", () => {
    const sql = `-- One row per refund.
with refunds as (
    select * from {{ source('shopify', 'refunds') }}
)
select refunds.*, orders.ordered_at
from refunds
join {{ ref("fct_orders") }} as orders using (order_id)
join {{ ref('fct_orders') }} as again using (order_id)`;
    expect(readSql(sql)).toEqual({
      reads: { refs: ["fct_orders"], sources: ["shopify.refunds"] },
    });
  });

  it("allows a semicolon or a brace inside quoted text or a comment", () => {
    const sql = "select 'a;b' as said, \"x;y\" from t -- done; really\n/* ; */";
    expect(readSql(sql)).toEqual({ reads: { refs: [], sources: [] } });
  });

  it("allows config, is_incremental, this, two-arg ref, macros, and Jinja comments", () => {
    const sql = `{# Incremental order facts with surrogate key; {{ run_query('ignored') }} #}
{{
  config(
    materialized='incremental',
    unique_key=['order_key'],
    incremental_strategy='merge',
    partition_by={'field': 'order_date', 'data_type': 'date'},
    cluster_by=['store_id'],
    on_schema_change='fail',
  )
}}
with base as (
  select
    {{ dbt_utils.generate_surrogate_key(['order_id', 'line_id']) }} as order_key,
    {{ dbt_utils.star(from=ref('dbt_dtc', 'stg_shopify__orders'), except=['_loaded_at']) }},
    {{ dbt.dateadd('day', -7, 'order_date') }} as lookback_date,
    {{ custom_macro('usd', precision=2, active=true, fallback=none) }} as amt
  from {{ ref("dbt_dtc", "stg_shopify__orders") }}
  {%- if is_incremental() -%}
  where updated_at > (select max(updated_at) from {{ this }})
  {%- else -%}
  where updated_at >= '2020-01-01'
  {%- endif -%}
)
select * from base`;
    expect(readSql(sql)).toEqual({
      reads: { refs: ["stg_shopify__orders"], sources: [] },
    });
  });

  it("reads sources and refs nested inside macro arguments", () => {
    const sql = `select * from {{ dbt_utils.union_relations(relations=[ref('fct_a'), source('shopify', 'orders')]) }}`;
    expect(readSql(sql)).toEqual({
      reads: { refs: ["fct_a"], sources: ["shopify.orders"] },
    });
  });

  it.each([
    ["{{ config(pre_hook='drop table orders') }} select 1", "config(pre_hook=...) isn't allowed"],
    [
      "{{ config(post_hook=['drop table orders']) }} select 1",
      "config(post_hook=...) isn't allowed",
    ],
    [
      "{{ config(sql_header='drop table orders;') }} select 1",
      "config(sql_header=...) isn't allowed",
    ],
    ["{{ config(materialized=env_var('MAT')) }} select 1", "must use literal values"],
    ["{{ run_query('drop table orders') }} select 1", "isn't allowed"],
    ["select {{ env_var('SECRET') }}", "isn't allowed"],
    ["select {{ adapter.execute('drop table orders') }}", "isn't allowed"],
    ["select {{ statement('q') }}", "isn't allowed"],
    ["select {{ ''.__class__ }}", "isn't allowed"],
    ["select {{ dbt_utils.star(from=run_query('select 1')) }}", "isn't allowed"],
    ["{% if true %} select 1 {% endif %}", "only {% if is_incremental() %}"],
    ["{% do run_query('drop table orders') %} select 1", "only {% if is_incremental() %}"],
    ["{% set x = 1 %} select 1", "only {% if is_incremental() %}"],
    ["select 1 {% if is_incremental() %} where 1=1", "isn't closed with {% endif %}"],
    ["select 1 {% endif %}", "no matching {% if is_incremental() %}"],
    ["select 1 {% else %} where 1=1", "no matching {% if is_incremental() %}"],
    ["{# unclosed comment select 1", "{# comment #} that isn't closed"],
    [
      `select {{ var("a {#", "d") }}, {{ run_query("drop table orders") }}, {{ var("#}", "d") }}`,
      "run_query",
    ],
    [
      `select {{ var("}} {#") }} {{ run_query("drop table orders") }} {{ var("#}") }}`,
      "isn't allowed",
    ],
    ["select 1; drop table orders", "no semicolon"],
    ["select 1 {% if is_incremental() %}; drop table orders {% endif %}", "no semicolon"],
    ["delete from orders", "must start with select or with"],
    ["select * from {{ ref('a') ", "{{ without its }}"],
    ["select 1 /* open", "isn't closed"],
    ["select * from {{ ref('a', 'b', 'c') }}", "Use ref('model') or ref('package', 'model')"],
  ])("refuses %s", (sql, problem) => {
    const read = readSql(sql);
    expect("problems" in read ? read.problems.join(" ") : "").toContain(problem);
  });
});
