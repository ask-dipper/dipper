import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { readMarts } from "./dbt.ts";

const ACME_DIR = resolve(import.meta.dirname, "../../../../fixtures/client");

describe("readMarts source column inheritance", () => {
  it("populates columns for pass-through staging models from declared source YAML", async () => {
    const marts = await readMarts(ACME_DIR);
    const orders = marts.find((mart) => mart.name === "stg_shopify_orders__orders");
    expect(orders).toBeDefined();
    expect(orders?.layer).toBe("staging");
    expect(orders?.columns.length).toBeGreaterThan(0);
    expect(orders?.columns.some((column) => column.name === "order_id")).toBe(true);
  });
});
