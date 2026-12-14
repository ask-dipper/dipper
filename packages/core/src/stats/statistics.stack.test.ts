// End to end: the registry reads Acme's Cube and the private Python service returns Analysis.
import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { AnalysisResult } from "./schema.ts";

it("runs all six statistics commands against Acme's planted cases", async () => {
  const context = await contextFor(readTestStack(), "sam@acme.com", { name: "cli" });
  const query = {
    measures: ["orders.count", "orders.order_value"],
    timeDimensions: [
      {
        dimension: "orders.ordered_at",
        granularity: "day",
        dateRange: ["2025-01-01", "2025-12-31"],
      },
    ],
  };
  const key = "customers.customer_key";
  const traits = [
    "customers.order_count",
    "customers.average_order_value",
    "customers.first_order_channel",
    "customers.days_since_last_order",
  ];
  // Acme adds buyers throughout the day. Keep the same population through the end of
  // the test year so new buyers don't change the seeded sample that scores the groups.
  const customer = {
    query: {
      dimensions: [key, ...traits],
      filters: [
        { member: "customers.first_order_at", operator: "beforeDate", values: ["2026-01-01"] },
      ],
    },
    key,
    traits,
  };
  const calls: [string, unknown][] = [
    ["stats.trend", { query, value: "orders.count", seasons: [7] }],
    ["stats.correlate", { query, value: "orders.count", other: "orders.order_value" }],
    ["stats.anomaly", { query, value: "orders.count", seasons: [7] }],
    [
      "stats.compare",
      {
        query,
        value: "orders.count",
        dates: { operator: "between", start: "2025-11-01", end: "2025-11-30" },
        comparison: "previous_period",
      },
    ],
    ["stats.cluster", customer],
    ["stats.drivers", { ...customer, group: "customers.first_order_channel", groupValue: "web" }],
  ];
  const results = new Map<string, AnalysisResult>();
  for (const [name, input] of calls) {
    const outcome = await runCommand(name, input, context);
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok || !Value.Check(AnalysisResult, outcome.result)) {
      throw new Error(`${name} returned no Analysis result.`);
    }
    expect(outcome.result.method.points).toBeGreaterThan(8);
    expect(outcome.result.table.rows.length).toBeGreaterThan(0);
    expect(outcome.asOf).not.toBeNull();
    results.set(name, outcome.result);
  }
  expect(results.get("stats.trend")?.strength.value).toBeGreaterThan(0);
  expect(
    results
      .get("stats.anomaly")
      ?.table.rows.some(
        (row) => String(row["period"]).startsWith("2025-11-28") && row["unusual"] === true,
      ),
  ).toBe(true);
  // The 60 frequent, high-spending web buyers planted in Acme are a group of their own.
  expect(
    results
      .get("stats.cluster")
      ?.table.rows.some(
        (row) => row["customers"] === 60 && String(row["description"]).includes("order count"),
      ),
  ).toBe(true);
  expect(results.get("stats.drivers")?.table.rows[0]).toMatchObject({
    trait: "customers.average_order_value",
  });
}, 180_000);
