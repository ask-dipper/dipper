import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { ModelRows } from "../marts/results.ts";
import { runCommand } from "../registry.ts";

it("samples a group through Cube with its text cut and its count still numeric", async () => {
  const context = await contextFor(readTestStack(), "dev@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const result = await runCommand(
    "mart.rows",
    {
      mart: "dim_products",
      where: [{ column: "product_type", operator: "equals", values: ["Apparel"] }],
      group_by: ["product_type"],
      characters: 3,
    },
    context,
  );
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
