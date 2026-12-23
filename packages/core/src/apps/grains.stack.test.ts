// Checks buckets shorter than a day against the real Cube in the local stack (compose.yaml):
// Cube's own hour, and the custom minute_15 and minute_30 Acme's model gives its order and sale dates.
// `pnpm test:stack` starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();

const Shown = Type.Object({
  result: Type.Object({
    current: Type.Object({ rows: Type.Array(Type.Record(Type.String(), Type.Unknown())) }),
  }),
});

/** answer.show's rows for orders on Saturday, March 1, 2025, which never change, by the bucket. */
async function ordersBy(
  granularity: string,
  dimension = "orders.ordered_at",
): Promise<Record<string, unknown>[]> {
  const context = await contextFor(config, "sam@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const run = await runCommand(
    "answer.show",
    {
      line: `Orders by ${granularity}, March 1, 2025`,
      inputs: {
        range: {
          type: "date_range",
          default: { operator: "between", start: "2025-03-01", end: "2025-03-01" },
        },
      },
      dataset: {
        measures: ["orders.count"],
        timeDimension: { dimension, granularity, dateRange: "$range" },
      },
      component: { type: "line", x: dimension, y: ["orders.count"] },
    },
    context,
  );
  expect(run).toMatchObject({ ok: true });
  return Value.Parse(Shown, run.ok ? run.result : undefined).result.current.rows;
}

const total = (rows: readonly Record<string, unknown>[]): number =>
  rows.reduce((sum, row) => sum + Number(row["orders.count"]), 0);

describe("buckets shorter than a day, against Cube", () => {
  it("buckets by the hour on the client's clock", async () => {
    const [day, hours] = await Promise.all([ordersBy("day"), ordersBy("hour")]);
    const starts = hours.map((row) => String(row["orders.ordered_at.hour"]));
    expect(starts.length).toBeGreaterThan(1);
    expect(starts.every((start) => /^2025-03-01T\d\d:00:00\.000$/.test(start))).toBe(true);
    expect(total(hours)).toBe(total(day));
  });

  it.each([
    ["minute_15", /^2025-03-01T\d\d:(00|15|30|45):00\.000$/],
    ["minute_30", /^2025-03-01T\d\d:(00|30):00\.000$/],
  ])("buckets by the model's %s", async (granularity, start) => {
    const [day, parts] = await Promise.all([ordersBy("day"), ordersBy(granularity)]);
    const starts = parts.map((row) => String(row[`orders.ordered_at.${granularity}`]));
    expect(starts.length).toBeGreaterThan(1);
    expect(starts.every((each) => start.test(each))).toBe(true);
    expect(total(parts)).toBe(total(day));
  });

  it("refuses minutes a time dimension lacks, with the line to add", async () => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const query = {
      measures: ["customers.count"],
      timeDimensions: [{ dimension: "customers.first_order_at", granularity: "minute_30" }],
    };
    expect(await runCommand("query.run", query, context)).toMatchObject({
      ok: false,
      error: {
        message:
          "customers.first_order_at has no minute_30 granularity in the Cube model. Add it to the dimension: granularities: [{ name: minute_30, interval: 30 minutes }].",
      },
    });
  });
});
