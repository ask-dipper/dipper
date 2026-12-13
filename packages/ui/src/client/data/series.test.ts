import type { DatasetResult } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { chartData as buildChartData, hasTimeAxis } from "./series.ts";

function chartData(...args: Parameters<typeof buildChartData>) {
  const data = buildChartData(...args);
  if (data === null) {
    throw new Error("Expected a chart within the size limits");
  }
  return data;
}

const week = { name: "orders.ordered_at.week", title: "Orders Ordered at", type: "time" as const };
const revenue = {
  name: "orders.net_revenue",
  title: "Orders Net Revenue",
  shortTitle: "Net Revenue",
  type: "number" as const,
  format: "currency",
};
const region = { name: "stores.region", title: "Stores Region", type: "string" as const };

function result(
  rows: DatasetResult["current"]["rows"],
  previous?: DatasetResult["current"]["rows"],
) {
  return {
    columns: [week, revenue],
    current: { dates: null, rows, truncated: false },
    comparison:
      previous === undefined
        ? null
        : {
            compare: "previous_period" as const,
            dates: { match: "in" as const, periods: [{ first: "2026-02-02", last: "2026-02-15" }] },
            rows: previous,
            truncated: false,
          },
    note: null,
  };
}

describe("chartData", () => {
  it("names a measure by the label the chart sets for it", () => {
    const rows = [{ [week.name]: "2026-02-16T00:00:00.000", [revenue.name]: 10 }];
    const data = chartData(
      { y: [revenue.name], labels: { [revenue.name]: "Net sales" } },
      result(rows),
      {},
    );
    expect(data.series.map((s) => s.label)).toEqual(["Net sales"]);
    expect(data.series[0]?.column.name).toBe(revenue.name);
    expect(data.rows[0]?.["s0"]).toBe(10);
  });

  it("puts the measures a line chart names in right on its right axis", () => {
    const orders = { name: "orders.count", title: "Orders Count", type: "number" as const };
    const rows = [{ [week.name]: "2026-02-16T00:00:00.000", [revenue.name]: 10, [orders.name]: 2 }];
    const data = chartData(
      { y: [revenue.name, orders.name], right: [orders.name] },
      { ...result(rows, rows), columns: [week, revenue, orders] },
      {},
    );
    expect(data.series.map((s) => s.axis)).toEqual([undefined, "right"]);
  });

  it("makes one series per measure, in time order, colored from the first slot", () => {
    const data = chartData(
      { y: [revenue.name] },
      result([
        { [week.name]: "2026-02-23T00:00:00.000", [revenue.name]: 20 },
        { [week.name]: "2026-02-16T00:00:00.000", [revenue.name]: 10 },
      ]),
      {},
    );
    expect(data.time).toBe(true);
    expect(data.series).toEqual([
      { key: "s0", label: "Net Revenue", column: revenue, color: "var(--chart-1)" },
    ]);
    expect(data.rows.map((row) => [row["label"], row["s0"]])).toEqual([
      ["Feb 16, 2026", 10],
      ["Feb 23, 2026", 20],
    ]);
  });

  it("keeps each region's revenue and color, including revenue with no region", () => {
    const rows = [
      { [week.name]: "2026-02-16T00:00:00.000", [region.name]: "West", [revenue.name]: 1 },
      { [week.name]: "2026-02-16T00:00:00.000", [region.name]: "East", [revenue.name]: 2 },
      { [week.name]: "2026-02-16T00:00:00.000", [region.name]: null, [revenue.name]: 3 },
    ];
    const data = chartData(
      { x: "orders.ordered_at", y: [revenue.name] },
      { ...result(rows), columns: [week, region, revenue] },
      { [region.name]: { East: 3 } },
    );
    expect(data.series.map(({ label, color, key }) => [label, color, data.rows[0]?.[key]])).toEqual(
      [
        ["West", "var(--chart-1)", 1],
        ["East", "var(--chart-3)", 2],
        ["–", "var(--chart-2)", 3],
      ],
    );
  });

  it("uses exactly the saved chart's grouping and keeps both comparison groups' values", () => {
    const period = { name: "orders.ordered_at", type: "time" as const, title: "Week" };
    const rows = [
      {
        [period.name]: "2026-02-16",
        [week.name]: "2026-02-17",
        [region.name]: "Selected",
        [revenue.name]: 2.14,
      },
      {
        [period.name]: "2026-02-16",
        [week.name]: "2026-02-18",
        [region.name]: "Population",
        [revenue.name]: 3.15,
      },
    ];
    const data = chartData(
      {
        x: period.name,
        y: [revenue.name],
        colors: { Selected: 1, Population: 2 },
        strokes: { Population: "dashed" },
      },
      { ...result(rows), columns: [week, region, revenue, period] },
      {},
      [period.name, region.name],
    );
    expect(data.series.map(({ label, color, stroke }) => [label, color, stroke])).toEqual([
      ["Selected", "var(--chart-1)", undefined],
      ["Population", "var(--chart-2)", "dashed"],
    ]);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({ s0_0: 2.14, s1_0: 3.15 });
  });

  it("draws a split value that appears only in the comparison period", () => {
    const current = [{ [week.name]: "2026-02-16", [region.name]: "West", [revenue.name]: 10 }];
    const previous = [{ [week.name]: "2026-02-09", [region.name]: "East", [revenue.name]: 7 }];
    const data = chartData(
      { y: [revenue.name] },
      { ...result(current, previous), columns: [week, region, revenue] },
      {},
    );

    expect(data.series.map((entry) => entry.label)).toEqual(["West", "East"]);
    expect(data.rows[0]).toMatchObject({ s0_0: 10, s1_0: null, s1_0_cmp: 7 });
  });

  it("matches reordered categories and leaves missing comparisons empty", () => {
    const data = chartData(
      { x: region.name, y: [revenue.name] },
      {
        ...result(
          [
            { [region.name]: "West", [revenue.name]: 10 },
            { [region.name]: "North", [revenue.name]: 20 },
            { [region.name]: "East", [revenue.name]: 30 },
          ],
          [
            { [region.name]: "East", [revenue.name]: 3 },
            { [region.name]: "West", [revenue.name]: 1 },
            { [region.name]: "South", [revenue.name]: 4 },
          ],
        ),
        columns: [region, revenue],
      },
      {},
    );
    expect(data.rows.map((row) => [row["label"], row["s0_cmp"]])).toEqual([
      ["West", 1],
      ["North", undefined],
      ["East", 3],
    ]);
  });

  it("matches numeric categories by raw value rather than their rounded labels", () => {
    const dimension = { name: "orders.score", title: "Score", type: "number" as const };
    const data = chartData(
      { x: dimension.name, y: [revenue.name] },
      {
        ...result(
          [
            { [dimension.name]: 1.001, [revenue.name]: 10 },
            { [dimension.name]: 1.002, [revenue.name]: 20 },
          ],
          [
            { [dimension.name]: 1.002, [revenue.name]: 2 },
            { [dimension.name]: 1.001, [revenue.name]: 1 },
          ],
        ),
        columns: [dimension, revenue],
      },
      {},
    );
    expect(data.rows.map((row) => row["s0_cmp"])).toEqual([1, 2]);
  });

  it("uses the numeric grouping as the default x axis and leaves out unselected measures", () => {
    const score = { name: "orders.score", title: "Score", type: "number" as const };
    const count = { name: "orders.count", title: "Count", type: "number" as const };
    const data = chartData(
      { y: [revenue.name] },
      {
        ...result([
          { [score.name]: 1, [revenue.name]: 10, [count.name]: 2 },
          { [score.name]: 2, [revenue.name]: 30, [count.name]: 3 },
        ]),
        columns: [score, revenue, count],
      },
      {},
      [score.name],
    );
    expect(data.rows.map((row) => [row["label"], row["s0"]])).toEqual([
      ["1", 10],
      ["2", 30],
    ]);
    expect(data.series.map((s) => s.column.name)).toEqual([revenue.name]);
  });

  it("uses time as the default x axis and splits by the numeric grouping", () => {
    const score = { name: "orders.score", title: "Score", type: "number" as const };
    const data = chartData(
      { y: [revenue.name] },
      {
        ...result([
          { [week.name]: "2026-02-16T00:00:00.000", [score.name]: 1, [revenue.name]: 10 },
          { [week.name]: "2026-02-16T00:00:00.000", [score.name]: 2, [revenue.name]: 20 },
        ]),
        columns: [score, week, revenue],
      },
      {},
      [score.name, "orders.ordered_at"],
    );
    expect(data.time).toBe(true);
    expect(data.series.map((s) => s.splitValue)).toEqual(["1", "2"]);
    expect(data.rows[0]).toMatchObject({ s0_0: 10, s1_0: 20 });
  });

  it("respects explicit categorical x when a numeric grouping comes first", () => {
    const score = { name: "orders.score", title: "Score", type: "number" as const };
    const data = chartData(
      { x: region.name, y: [revenue.name] },
      {
        ...result([
          { [region.name]: "West", [score.name]: 1, [revenue.name]: 10 },
          { [region.name]: "West", [score.name]: 2, [revenue.name]: 20 },
        ]),
        columns: [score, region, revenue],
      },
      {},
      [score.name, region.name],
    );
    expect(data.rows[0]).toMatchObject({ label: "West", s0_0: 10, s1_0: 20 });
  });

  it("lines the comparison up by bucket order", () => {
    const data = chartData(
      { y: [revenue.name] },
      result(
        [
          { [week.name]: "2026-02-16T00:00:00.000", [revenue.name]: 10 },
          { [week.name]: "2026-02-23T00:00:00.000", [revenue.name]: 20 },
        ],
        [
          { [week.name]: "2026-02-02T00:00:00.000", [revenue.name]: 7 },
          { [week.name]: "2026-02-09T00:00:00.000", [revenue.name]: 8 },
        ],
      ),
      {},
    );
    expect(data.series[0]?.comparisonKey).toBe("s0_cmp");
    expect(data.rows[1]).toMatchObject({ s0: 20, s0_cmp: 8, label_cmp: "Feb 9, 2026" });
  });
});

describe("a chart's time axis", () => {
  it("says the size of its buckets from Cube's column name, which event markers place by", () => {
    const data = chartData({ x: week.name, y: [revenue.name] }, result([]), {});
    expect(data).toMatchObject({ time: true, granularity: "week" });
    expect(hasTimeAxis({ x: week.name, y: [revenue.name] }, result([]))).toBe(true);
    expect(hasTimeAxis({ x: region.name, y: [revenue.name] }, result([]))).toBe(false);
  });
});
