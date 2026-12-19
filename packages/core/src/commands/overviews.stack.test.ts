import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { answer } from "../test/result.ts";
import { Overview } from "../notes/overview-schema.ts";
const as = async (email: string) =>
  contextFor(readTestStack(), email, { name: "web", via: "session" });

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
