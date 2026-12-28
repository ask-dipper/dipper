// Every command that takes a day of a load refuses one the calendar doesn't have, before a run starts.
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { setUp } from "../test/sources.ts";

const NO_SUCH_DAY = "2026-02-30";
const LOAD = { load: "shopify_orders_dlt_load" };
const DAYS = { from: NO_SUCH_DAY, to: "2026-03-02" };
const TABLE = {
  source: "bigquery",
  connection: "vendor",
  table: "shipments",
  primary_key: ["order_id"],
  window_column: "updated_at",
};

it.each([
  ["load.history.preview", { ...LOAD, ...DAYS }, "from"],
  ["load.history.start", { ...LOAD, ...DAYS }, "from"],
  ["load.history.extend", { ...LOAD, from: NO_SUCH_DAY }, "from"],
  ["load.history.adopt.preview", { ...LOAD, ...DAYS }, "from"],
  ["load.history.trim.preview", { ...LOAD, cutoff: NO_SUCH_DAY }, "cutoff"],
  ["source.table.key.check", { ...TABLE, ...DAYS }, "from"],
])("%s refuses February 30", async (command, input, field) => {
  const { context } = await setUp();
  const answer = await runCommand(command, input, context);
  expect(answer).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(answer)).toContain(`${field} must match format`);
});
