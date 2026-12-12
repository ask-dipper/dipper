import { describe, expect, it } from "bun:test";
import { referenceMarks } from "./reference-lines.ts";
import type { ChartData, ChartSeries } from "./series.ts";

const revenue = {
  name: "orders.net_revenue",
  title: "Net Revenue",
  type: "number" as const,
  format: "currency",
  aggType: "sum",
};
const count = { name: "orders.count", title: "Orders", type: "number" as const, aggType: "count" };

const online: ChartSeries = {
  key: "s0",
  label: "Online",
  column: revenue,
  color: "var(--chart-1)",
};
const wholesale: ChartSeries = {
  key: "s1",
  label: "Wholesale",
  column: revenue,
  color: "var(--chart-2)",
};

function chart(series: ChartSeries[], values: (number | null)[][]): ChartData {
  const rows = values.map((bucket, index) => ({
    date: new Date(2026, 0, 1 + index),
    label: `Day ${String(index)}`,
    ...Object.fromEntries(series.map((s, i) => [s.key, bucket[i] ?? null])),
  }));
  return { time: true, series, rows };
}

const ONE = chart([online], [[100], [300], [1100]]);
const DRAWN = { truncated: false, stacked: false };

describe("referenceMarks", () => {
  it("draws nothing for a chart that sets none", () => {
    expect(referenceMarks(undefined, ONE, DRAWN)).toEqual([]);
  });

  it("draws a preset value in the first measure's format, in the theme's color", () => {
    expect(referenceMarks([{ value: 500 }], ONE, DRAWN)).toEqual([
      { key: "0", value: 500, text: "$500", hint: "$500", color: "var(--theme-neutral)" },
    ]);
    expect(referenceMarks([{ value: 500, label: "Target", color: "good" }], ONE, DRAWN)).toEqual([
      {
        key: "0",
        value: 500,
        text: "Target $500",
        hint: "Target $500",
        color: "var(--theme-good)",
      },
    ]);
  });

  it("draws the average and the median of the values the chart draws", () => {
    const marks = referenceMarks([{ how: "average" }, { how: "median" }], ONE, DRAWN);
    expect(marks).toEqual([
      {
        key: "0-s0",
        value: 500,
        text: "Average $500",
        hint: "Average of Online: $500",
        color: "var(--chart-1)",
      },
      {
        key: "1-s0",
        value: 300,
        text: "Median $300",
        hint: "Median of Online: $300",
        color: "var(--chart-1)",
      },
    ]);
  });

  it("writes the label a line sets in place of Average or Median", () => {
    const [mark] = referenceMarks([{ how: "median", label: "Typical day" }], ONE, DRAWN);
    expect(mark?.text).toBe("Typical day $300");
  });

  it("skips buckets with no value, and draws nothing when none has one", () => {
    const gaps = chart([online], [[100], [null], [300]]);
    expect(referenceMarks([{ how: "average" }], gaps, DRAWN)[0]?.value).toBe(200);
    expect(referenceMarks([{ how: "average" }], chart([online], [[null]]), DRAWN)).toEqual([]);
  });

  it("draws one line for each series of a split chart, with only its value", () => {
    const split = chart(
      [online, wholesale],
      [
        [100, 10],
        [300, 30],
      ],
    );
    expect(referenceMarks([{ how: "average" }], split, DRAWN)).toEqual([
      {
        key: "0-s0",
        value: 200,
        text: "$200",
        hint: "Average of Online: $200",
        color: "var(--chart-1)",
      },
      {
        key: "0-s1",
        value: 20,
        text: "$20.00",
        hint: "Average of Wholesale: $20.00",
        color: "var(--chart-2)",
      },
    ]);
  });

  it("draws the line of the measure named, of a chart with several", () => {
    const orders: ChartSeries = {
      key: "s1",
      label: "Orders",
      column: count,
      color: "var(--chart-2)",
    };
    const two = chart(
      [online, orders],
      [
        [100, 1],
        [300, 5],
      ],
    );
    expect(referenceMarks([{ how: "median", of: "orders.count" }], two, DRAWN)).toEqual([
      {
        key: "0-s1",
        value: 3,
        text: "Median 3",
        hint: "Median of Orders: 3",
        color: "var(--chart-2)",
      },
    ]);
  });

  it("draws one line of a stack's totals", () => {
    const split = chart(
      [online, wholesale],
      [
        [100, 10],
        [300, 30],
      ],
    );
    expect(
      referenceMarks([{ how: "average" }], split, { truncated: false, stacked: true }),
    ).toEqual([
      {
        key: "0-total",
        value: 220,
        text: "Average $220",
        hint: "Average of the totals: $220",
        color: "var(--theme-neutral)",
      },
    ]);
  });

  it("draws no average or median from part of the rows, and still draws a preset", () => {
    const lines = [{ how: "median" as const }, { value: 500 }];
    const marks = referenceMarks(lines, ONE, { truncated: true, stacked: false });
    expect(marks.map((mark) => mark.key)).toEqual(["1"]);
  });
});
