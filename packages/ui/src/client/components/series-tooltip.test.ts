import { describe, expect, it } from "bun:test";
import type { TooltipRow } from "@dipper/charts";
import type { ChartSeries } from "../data/series.ts";
import { stackRows, tooltipRows } from "./series-tooltip.ts";

const orders = { type: "number" as const, name: "orders.count", title: "Orders", aggType: "count" };
const returning: ChartSeries = {
  key: "s0",
  label: "Returning",
  column: orders,
  color: "blue",
  comparisonKey: "s0_cmp",
};
const fresh: ChartSeries = { key: "s1", label: "New", column: orders, color: "green" };
const point = { s0: 10, s1: 700, s0_cmp: 20, label_cmp: "Jan 5" };

const written = (rows: readonly TooltipRow[]): string[] =>
  rows.map(({ label, value }) => `${label}: ${String(value)}`);

describe("a series chart's tooltip", () => {
  it("totals the segments a stack draws, so a segment left out leaves the total", () => {
    expect(written(stackRows([fresh], point))).toEqual(["New: 700"]);
    expect(written(stackRows([returning, fresh], point)).at(-2)).toBe("Total: 710");
  });

  it("writes share and raw value per segment and full bucket raw totals on a 100% stack", () => {
    const normalized = {
      s0: 0.423,
      s1: 0.577,
      s0__raw: 423,
      s1__raw: 577,
      s0_cmp: 200,
      label_cmp: "Jan 5",
    };
    const all = [returning, fresh];
    expect(written(stackRows(all, normalized, all))).toEqual([
      "Returning: 42.3% (423)",
      "New: 57.7% (577)",
      "Total: 1,000",
      "Total (Jan 5): 200",
    ]);
    // Hiding a series keeps Total at the full bucket raw total so <raw> / Total = <share>.
    expect(written(stackRows([fresh], normalized, all))).toEqual([
      "New: 57.7% (577)",
      "Total: 1,000",
      "Total (Jan 5): 200",
    ]);
  });

  it("writes no row for a series or a comparison period the legend leaves out", () => {
    const rows = (hidden: string[]) =>
      written(tooltipRows([returning, fresh], point, new Set(hidden)));
    expect(rows([])).toEqual(["Returning: 10", "Returning (Jan 5): 20", "New: 700"]);
    expect(rows(["s0"])).toEqual(["Returning (Jan 5): 20", "New: 700"]);
    expect(rows(["s0_cmp", "s1"])).toEqual(["Returning: 10"]);
  });
});
