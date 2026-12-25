import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { ModelRows } from "../warehouse/mart-rows-result.ts";
import { runAs } from "../test/stack.ts";

it("samples a group through Cube with its text cut and its count still numeric", async () => {
  const result = await runAs("dev@acme.com", "mart.rows", {
    mart: "dim_products",
    where: [{ column: "product_type", operator: "equals", values: ["Apparel"] }],
    group_by: ["product_type"],
    characters: 3,
  });
  expect(result).toMatchObject({
    ok: true,
    result: {
      mart: "dim_products",
      table: "marts.dim_products",
      columns: { product_type: "VARCHAR", count: "BIGINT" },
      rows: [{ product_type: "App…" }],
    },
  });
  const sample = Value.Parse(ModelRows, result.ok && result.result);
  expect(sample.rows[0]?.["count"]).toBeGreaterThan(0);
});
