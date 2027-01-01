// Exercise the real in-memory DuckDB on both sides of a vector boundary.
import { DuckDBVector } from "@duckdb/node-api";
import { expect, it } from "bun:test";
import type { QueryResult } from "../cube/schema.ts";
import { runSql } from "../test/sql.ts";

const size = DuckDBVector.standardSize();

function sample(): QueryResult {
  return {
    columns: [
      { name: "orders.id", title: "Index", type: "number" },
      { name: "orders.cost", title: "Cost", type: "number" },
      { name: "orders.paid", title: "Paid", type: "boolean" },
      { name: "orders.source", title: "Source", type: "string" },
    ],
    rows: Array.from({ length: 2 * size + 3 }, (_, i) => ({
      "orders.id": i,
      "orders.cost": i % 5 === 0 ? null : i + 0.25,
      "orders.paid": i % 7 === 0 ? null : i % 2 === 0,
      "orders.source": i % 3 === 0 ? null : `Café ${String(i)} 🛒`,
    })),
    truncated: false,
  };
}

it("does not reorder rows across small pages, vectors and a page needing casts", async () => {
  const input = sample();
  const prefix = { ...input, rows: input.rows.slice(0, 1) };
  const mixed = sample();
  mixed.rows[1] = { "orders.id": 1, "orders.paid": "false" };
  async function* pages() {
    for (const page of [prefix, input, mixed, prefix]) {
      yield await Promise.resolve(page);
    }
  }
  const result = await runSql(
    { columns: input.columns, pages: pages() },
    "SELECT orders_id FROM result",
  );
  expect(result.rows.map((row) => row["orders.id"])).toEqual(
    [prefix, input, mixed, prefix].flatMap(({ rows }) => rows.map((row) => row["orders.id"])),
  );
});
