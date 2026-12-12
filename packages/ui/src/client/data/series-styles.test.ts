// Series styles (concept/apps.md#series-styles): the colors and strokes a chart sets by hand.
import type { DatasetResult } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { comboData } from "./combo.ts";
import { scatterData } from "./scatter.ts";
import { chartData } from "./series.ts";

const week = { name: "orders.ordered_at.week", title: "Week", type: "time" as const };
const channel = { name: "orders.channel", title: "Channel", type: "string" as const };
const revenue = { name: "orders.net_revenue", title: "Net revenue", type: "number" as const };
const forecast = { name: "orders.forecast", title: "Forecast", type: "number" as const };
const orders = { name: "orders.count", title: "Orders", type: "number" as const };

const WEEK = "2026-02-16T00:00:00.000";

const result = (
  columns: DatasetResult["columns"],
  rows: DatasetResult["current"]["rows"],
): DatasetResult => ({
  columns,
  current: { dates: null, rows, truncated: false },
  comparison: null,
  note: null,
});

const measures = result(
  [week, revenue, forecast, orders],
  [{ [week.name]: WEEK, [revenue.name]: 10, [forecast.name]: 12, [orders.name]: 2 }],
);
const split = result(
  [week, channel, revenue],
  ["Email", "Paid social", "Search"].map((value) => ({
    [week.name]: WEEK,
    [channel.name]: value,
    [revenue.name]: 10,
  })),
);

const y = [revenue.name, forecast.name, orders.name];
const colorsOf = (data: ReturnType<typeof chartData>): string[] =>
  (data?.series ?? []).map(({ color }) => color);

describe("a chart's own series colors", () => {
  it("gives a measure the slot the chart sets, and the others the slots left, in order", () => {
    expect(colorsOf(chartData({ y }, measures, {}))).toEqual([
      "var(--chart-1)",
      "var(--chart-2)",
      "var(--chart-3)",
    ]);
    // The forecast takes slot 1, so revenue moves to the next free one instead of sharing it.
    expect(colorsOf(chartData({ y, colors: { [forecast.name]: 1 } }, measures, {}))).toEqual([
      "var(--chart-2)",
      "var(--chart-1)",
      "var(--chart-3)",
    ]);
  });

  it("colors a split chart's values by name, over the client's colors for the dimension", () => {
    const slotMap = { [channel.name]: { Email: 4, Search: 5 } };
    const data = chartData(
      { y: [revenue.name], colors: { Email: 7, "Paid social": 2 } },
      split,
      slotMap,
    );
    expect(colorsOf(data)).toEqual(["var(--chart-7)", "var(--chart-2)", "var(--chart-5)"]);
  });

  it("colors a combo chart's bars and lines", () => {
    const data = comboData(
      { bars: [revenue.name], lines: [forecast.name], colors: { [forecast.name]: 6 } },
      measures,
      {},
    );
    expect(data?.bars.map(({ color }) => color)).toEqual(["var(--chart-1)"]);
    expect(data?.lines.map(({ color }) => color)).toEqual(["var(--chart-6)"]);
  });

  it("colors a scatter plot's groups by value, and its points by its y with no group", () => {
    const points = result(
      [channel, orders, revenue],
      ["Email", "Search"].map((value, i) => ({
        [channel.name]: value,
        [orders.name]: i + 1,
        [revenue.name]: 10,
      })),
    );
    const plot = { x: orders.name, y: revenue.name };
    const grouped = scatterData(
      { ...plot, group: channel.name, colors: { Search: 8 } },
      points,
      {},
    );
    expect(grouped?.groups.map(({ color }) => color)).toEqual(["var(--chart-1)", "var(--chart-8)"]);
    const one = scatterData({ ...plot, colors: { [revenue.name]: 3 } }, points, {});
    expect(one?.groups.map(({ color }) => color)).toEqual(["var(--chart-3)"]);
  });
});

describe("a chart's dashed and dotted lines", () => {
  it("marks the measures the chart names, and leaves the rest solid", () => {
    const data = chartData({ y, strokes: { [forecast.name]: "dashed" } }, measures, {});
    expect(data?.series.map(({ stroke }) => stroke)).toEqual([undefined, "dashed", undefined]);
  });

  it("marks a split chart's values by name", () => {
    const data = chartData({ y: [revenue.name], strokes: { Search: "dotted" } }, split, {});
    expect(data?.series.map(({ stroke }) => stroke)).toEqual([undefined, undefined, "dotted"]);
  });
});
