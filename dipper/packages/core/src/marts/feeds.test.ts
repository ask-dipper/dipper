import { expect, test } from "bun:test";
import { readsOf } from "./feeds.ts";

test.each([
  "select * from {{ ref('orders') }}",
  "select * from {{ ref ('orders',) }}",
  "select * from {{ ref('shop', 'orders', version=2) }}",
  "select split_part(sku, '--', 1) as a from {{ ref('orders') }}",
  "select 'a/*' as glob from {{ ref('orders') }} /* note */",
  "{# old -- note #} select * from {{ ref('orders') }}",
  "select 1 /* a -- b */ from {{ ref('orders') }}",
  // dbt renders the Jinja in a SQL comment, so the model depends on what it names.
  "select 1\n-- depends_on: {{ ref('orders') }}",
])("A model reads what dbt takes it to depend on: %s", (sql) => {
  expect(readsOf(sql).models).toEqual(["orders"]);
});

test("A source is read past quoted dashes, and a name only in a Jinja comment isn't read.", () => {
  expect(readsOf("select replace(sku, '--', '-') from {{ source('raw_shop', 'orders') }}")).toEqual(
    {
      models: [],
      sources: ["raw_shop.orders"],
    },
  );
  expect(readsOf("select 1 {# {{ ref('orders') }} {{ source('raw_shop', 'orders') }} #}")).toEqual({
    models: [],
    sources: [],
  });
});
