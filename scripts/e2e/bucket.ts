// The Data page and developer SQL both compile a per-request Cube draft.
import { strict as assert } from "node:assert";
import { dipper } from "./dipper.ts";
import { listAt, textAt } from "./read.ts";

export async function verifyBucket(): Promise<void> {
  const as = "dev@e2e.test";
  const sql = await dipper({
    as,
    command: "warehouse.query",
    input: { sql: "select max(order_id) as marker from lake.development_marts.fct_trim_orders" },
  });
  assert(sql.ok, "warehouse.query failed");
  assert.equal(textAt(listAt(sql.result, "rows")[0], "marker"), "bucket-2999");
  const invalid = await dipper({
    as,
    command: "warehouse.query",
    input: { sql: "select missing_column from lake.development_marts.fct_trim_orders" },
  });
  assert(!invalid.ok, "An unknown column unexpectedly succeeded");
  assert.match(invalid.message, /unknown column|could not bind/iu);
  const mart = await dipper({
    as,
    command: "mart.rows",
    input: { mart: "fct_trim_orders", rows: 1, columns: ["order_id"] },
  });
  assert(mart.ok, "mart.rows failed");
  assert.match(JSON.stringify(listAt(mart.result, "rows")[0]), /bucket-\d{4}/u);
}
