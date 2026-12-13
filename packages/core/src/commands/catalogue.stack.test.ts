// Run on the installed starter definitions. Fake metadata alone cannot tell us
// whether an example names a real metric or a chart leads back to its source.
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { answer } from "../test/result.ts";
import { Overview } from "../notes/overview-schema.ts";
import { ExampleView } from "../discover/example-schema.ts";
import { Launch } from "../discover/share-schema.ts";
import { memoryAlerts } from "../alerts/store.ts";
import { CheckResult } from "../alerts/schema.ts";

const as = async (email: string) =>
  contextFor(readTestStack(), email, { name: "web", via: "session" });

it("launches only questions supported by the viewer’s installed fields", async () => {
  const ctx = await as("sam@acme.com");
  const ask = async (id: string) => runCommand("question.ask", { id, version: 1 }, ctx);
  expect(answer(Launch, await ask("question:orders")).text).toContain("orders");
  expect(answer(Launch, await ask("question:channel")).text).toContain("net revenue");
  expect(await ask("question:campaign")).toMatchObject({
    ok: false,
    error: { code: "restricted" },
  });
});

it("traces weekly revenue to Shopify and limits a finance metric to finance readers", async () => {
  const ctx = await as("sam@acme.com");
  const read = async (id: string) =>
    answer(Overview, await runCommand("note.overview", { id }, ctx));
  const chart = "component:weekly-sales:rev_trend";
  const metric = "metric:sales.net_revenue";
  const source = "source:shopify_orders";
  const start = await read(chart);
  expect(start.dependencies.map((d) => d.id)).toEqual([
    "dataset:weekly-sales:revenue_weekly",
    metric,
    source,
  ]);
  expect((await read(source)).usedBy.map((o) => o.id)).toContain(metric);
  expect((await read(chart)).cached).toBe(true);
  const finance = { id: "metric:margins.gross_margin" };
  expect(await runCommand("note.overview", finance, await as("maya@acme.com"))).toMatchObject({
    ok: true,
  });
  expect(await runCommand("note.overview", finance, ctx)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("checks low stock against the available inventory model without setting up an alert", async () => {
  const ctx = { ...(await as("sam@acme.com")), alerts: memoryAlerts() };
  const id = "example:low";
  const example = answer(ExampleView, await runCommand("example.get", { id }, ctx));
  expect(example.condition).toEqual({
    measure: "store_inventory.avg_days_of_supply",
    split: "store_inventory.product_title",
    comparison: "below",
    threshold: 7,
  });
  const result = answer(
    CheckResult,
    await runCommand("example.check", { id, version: example.version }, ctx),
  );
  expect(result.triggered).toBe(Number(result.row["matches"]) > 0);
  expect(await ctx.alerts.list("sam@acme.com")).toEqual([]);
  const reorder = answer(ExampleView, await runCommand("example.get", { id: "example:buy" }, ctx));
  expect(reorder.ready).toBe(true);
  expect(reorder.requires).toEqual([
    "store_inventory.avg_days_of_supply",
    "store_inventory.product_title",
  ]);
});
