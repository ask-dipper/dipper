import { describe, expect, it } from "bun:test";
import { withDepth } from "./depth.ts";
import type { ChartData, ChartSeries } from "./series.ts";

const sales: ChartSeries = {
  key: "sales",
  label: "Sales",
  column: { name: "orders.sales", type: "number", title: "Sales" },
  color: "var(--chart-1)",
};

function chart(values: readonly (number | null)[], more: Partial<ChartData> = {}): ChartData {
  return {
    rows: values.map((value, index) => ({ label: `Channel ${String(index)}`, sales: value })),
    series: [sales],
    time: false,
    ...more,
  };
}

const at = (percent: number): string =>
  `color-mix(in oklab, var(--chart-1) ${String(percent)}%, var(--chart-background))`;

describe("withDepth", () => {
  it("shades one measure's bars by depth: the largest in the full color, the smallest palest", () => {
    const [shaded] = withDepth("bar", chart([100, 40, 70, null]));
    expect(shaded?.fills).toEqual([at(100), at(70), at(85), "var(--chart-1)"]);
  });

  it("leaves bars over time, several series, a comparison, and other kinds in one color", () => {
    const flat = (series: readonly ChartSeries[]) => series.map((one) => one.fills);
    expect(flat(withDepth("bar", chart([1, 2], { time: true })))).toEqual([undefined]);
    expect(flat(withDepth("line", chart([1, 2])))).toEqual([undefined]);
    expect(flat(withDepth("stacked_bar", chart([1, 2])))).toEqual([undefined]);
    const compared = chart([1, 2], { series: [{ ...sales, comparisonKey: "sales_cmp" }] });
    expect(flat(withDepth("bar", compared))).toEqual([undefined]);
    const two = chart([1, 2], { series: [sales, { ...sales, key: "returns" }] });
    expect(flat(withDepth("bar", two))).toEqual([undefined, undefined]);
  });

  it("keeps bars of equal height in the full color", () => {
    expect(withDepth("bar", chart([5, 5]))[0]?.fills).toEqual([at(100), at(100)]);
  });
});
