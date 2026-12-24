import type { DatasetResult } from "@dipper/contracts";
import { describe, expect, it } from "bun:test";
import { chartData } from "./series.ts";

const SHIPPED = "orders.shipped_at.week";
const COUNT = "orders.count";

const period = (rows: readonly (readonly [string | null, number])[]) => ({
  dates: { match: "in" as const, periods: [] },
  truncated: false,
  rows: rows.map(([week, count]) => ({ [SHIPPED]: week, [COUNT]: count })),
});

function byWeek(
  current: readonly (readonly [string | null, number])[],
  previous: readonly (readonly [string | null, number])[],
) {
  const result: DatasetResult = {
    columns: [
      { name: SHIPPED, type: "time", title: "Shipped" },
      { name: COUNT, type: "number", title: "Orders" },
    ],
    current: period(current),
    comparison: { compare: "previous_period", ...period(previous) },
    note: null,
  };
  return chartData({ y: [COUNT] }, result, {});
}

describe("a chart over time with rows that have no date", () => {
  it("leaves them out, counts them, and still pairs each bucket with its comparison", () => {
    const data = byWeek(
      [
        [null, 9],
        ["2026-11-02", 1],
        ["2026-11-09", 2],
      ],
      [
        ["2026-10-19", 3],
        ["2026-10-26", 4],
        [null, 5],
      ],
    );
    expect(data?.rows).toMatchObject([
      { date: new Date("2026-11-02"), s0: 1, s0_cmp: 3 },
      { date: new Date("2026-11-09"), s0: 2, s0_cmp: 4 },
    ]);
    expect(data?.rows).toHaveLength(2);
    expect(data?.buckets?.current.map(([week]) => week)).toEqual(["2026-11-02", "2026-11-09"]);
    expect(data?.undated).toBe(1);
  });

  it("counts none when every row has a date", () => {
    expect(byWeek([["2026-11-02", 1]], [])).not.toHaveProperty("undated");
  });
});
