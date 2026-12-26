import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { ModelRows } from "../warehouse/mart-rows-result.ts";
import { runAs } from "../test/stack.ts";

it("reads a model's first rows through Cube, with long text cut and each column's type", async () => {
  const result = await runAs("dev@acme.com", "mart.rows", {
    mart: "dim_products",
    rows: 2,
    characters: 3,
  });
  const sample = Value.Parse(ModelRows, result.ok && result.result);
  expect(sample).toMatchObject({
    mart: "dim_products",
    table: "marts.dim_products",
    columns: { product_type: "VARCHAR" },
  });
  expect(sample.rows).toHaveLength(2);
  expect(Object.keys(sample.rows[0] ?? {})).toEqual(Object.keys(sample.columns));
  expect(sample.rows[0]?.["product_type"]).toMatch(/^.{3}…$/u);
});
