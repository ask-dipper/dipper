// Runs Home's metric commands against the real Cube in the local stack (compose.yaml), with
// Acme's model and its dipper.config.yaml. `pnpm test:stack` starts the stack first.
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { HomeMetricResult } from "../metrics/result.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();

async function run(email: string, name: string, input: unknown) {
  return runCommand(
    name,
    input,
    await contextFor(config, email, { name: "cli", via: "process", scope: "write" }),
  );
}

describe("Home's metrics against Cube", () => {
  it("lists Acme's four metrics for Home, which every group can query", async () => {
    expect(await run("sam@acme.com", "home.metric.list", {})).toMatchObject({
      ok: true,
      result: {
        metrics: [
          { name: "sales.net_revenue", title: "Net revenue", better: "higher" },
          { name: "orders.count", title: "Orders", better: "higher" },
          { name: "orders.average_order_value", title: "Average order value" },
          { name: "sales.refund_rate", title: "Refund rate", better: "lower" },
        ],
      },
    });
  });

  it("reads a metric over the last 7 completed days, against the 7 days before", async () => {
    const ran = await run("sam@acme.com", "home.metric.run", { metric: "sales.net_revenue" });
    expect(ran).toMatchObject({
      ok: true,
      result: {
        columns: [{ name: "sales.net_revenue", format: "currency", better: "higher" }],
        comparison: { compare: "previous_period" },
        note: null,
      },
    });
    // A value for each of the 7 days of both periods, with 0 for a day with no sales.
    const trend = ran.ok ? Value.Parse(HomeMetricResult, ran.result).trend : undefined;
    expect(trend?.current).toHaveLength(7);
    expect(trend?.previous).toHaveLength(7);
    expect([...(trend?.current ?? []), ...(trend?.previous ?? [])]).not.toContain(null);
  });

  it("refuses a metric of a cube only finance can query, and reads it for finance", async () => {
    const input = { metric: "margins.gross_margin" };
    expect(await run("sam@acme.com", "home.metric.run", input)).toMatchObject({
      ok: false,
      error: { code: "restricted" },
    });
    expect(await run("maya@acme.com", "home.metric.run", input)).toMatchObject({
      ok: true,
      result: { comparison: { compare: "previous_period" } },
    });
  });

  it("refuses a metric whose cube names no date", async () => {
    expect(
      await run("sam@acme.com", "home.metric.run", { metric: "customers.count" }),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
