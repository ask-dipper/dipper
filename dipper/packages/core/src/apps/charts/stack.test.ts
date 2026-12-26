import { expect, it } from "bun:test";
import { referenceMarks } from "./reference-lines.ts";
import type { ChartSeries } from "./series.ts";
import { stackTotals } from "./stack.ts";

const series: ChartSeries[] = ["East", "West"].map((key) => ({
  key,
  label: key,
  column: { name: "orders.count", title: "Orders", type: "number", aggType: "count" },
  color: "blue",
  comparisonKey: `${key}Before`,
}));

it("distinguishes a stack totaling zero from one with no values in either period", () => {
  expect(stackTotals(series, { East: null, West: 0, EastBefore: null })).toEqual({
    current: 0,
    comparison: null,
  });
  expect(stackTotals(series, { West: null, EastBefore: 2, WestBefore: 3 })).toEqual({
    current: null,
    comparison: 5,
  });
});

it("skips an empty bucket but includes a real zero in an average of stack totals", () => {
  const rows = [
    { East: null, West: null },
    { East: 0, West: null },
    { East: 2, West: 6 },
  ];
  const marks = referenceMarks(
    [{ how: "average" }],
    { series, rows, time: false },
    { stacked: true, truncated: false },
  );
  expect(marks.map((mark) => mark.value)).toEqual([4]);
});
