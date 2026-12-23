// End to end: freshness.list reads Acme's Cube model and published coverage in the local stack
// (compose.yaml). `pnpm test:stack` starts the stack first.
import { readTestStack } from "../config.ts";
import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { contextFor } from "../context.ts";
import { Freshness } from "../sources/freshness.ts";
import { runCommand } from "../registry.ts";

it("lists Acme's sources, each with a time and the cubes that read it", async () => {
  const context = await contextFor(readTestStack(), "maya@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const outcome = await runCommand("freshness.list", {}, context);
  expect(outcome).toMatchObject({ ok: true });
  if (!outcome.ok || !Value.Check(Freshness, outcome.result)) {
    throw new Error("freshness.list returned no sources.");
  }
  const bySource = new Map(outcome.result.sources.map((each) => [each.source, each]));
  expect(bySource.get("shopify_orders")?.cubes).toEqual<unknown>(
    expect.arrayContaining(["orders", "sales", "blended_performance", "loop_returns"]),
  );
  expect(bySource.get("shopify_products")?.cubes).toEqual<unknown>(
    expect.arrayContaining(["products", "landing_pages", "store_inventory"]),
  );
  expect([...bySource.keys()].sort()).toEqual([
    "google_ads",
    "loop_returns",
    "meta_ads_breakdowns",
    "meta_ads_insights",
    "meta_ads_objects",
    "shopify_costs",
    "shopify_inventory",
    "shopify_landing_pages",
    "shopify_orders",
    "shopify_products",
    "shopify_sessions",
    "tiktok_ads",
  ]);
  for (const source of bySource.values()) {
    expect(source.completeUntil).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  }
});
