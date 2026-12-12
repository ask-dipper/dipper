// What a dbt model's SQL reads, as the feeds of mart.list and mart.get.
import { describe, expect, it } from "bun:test";
import { readsOf } from "./feeds.ts";

describe("what a model's SQL reads", () => {
  it("names each model and staging table once, by name", () => {
    const sql = `with o as (select * from {{ ref('stg_orders') }}),
      t as (select * from {{ source("shopify_orders", 'stg_shopify_orders__order_tags') }})
      select * from o join {{ ref('toolkit', 'dim_days') }} using (day)
      join {{ ref('stg_orders') }} using (order_id)`;
    expect(readsOf(sql)).toEqual({
      models: ["dim_days", "stg_orders"],
      sources: ["shopify_orders.stg_shopify_orders__order_tags"],
    });
  });

  it("leaves out a model named only in a comment", () => {
    const sql = `-- was {{ ref('old_orders') }}
      /* {{ ref('older') }} */ {# {{ ref('oldest') }} #}
      select 1 from {{ ref('fct_sales') }}`;
    expect(readsOf(sql)).toEqual({ models: ["fct_sales"], sources: [] });
  });
});
