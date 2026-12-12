import type { DatasetResult } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { resultOf } from "../../../stories/sample.ts";
import { comboData } from "./combo.ts";

type Rows = DatasetResult["current"]["rows"];

const week = { name: "sales.happened_at.week", title: "Sales Happened at", type: "time" as const };
const channel = { name: "sales.channel", title: "Sales Channel", type: "string" as const };
const revenue = {
  name: "sales.net_revenue",
  title: "Sales Net Revenue",
  shortTitle: "Net Revenue",
  type: "number" as const,
  format: "currency",
};
const orders = { name: "sales.orders", title: "Sales Orders", type: "number" as const };
const rate = {
  name: "sales.return_rate",
  title: "Sales Return Rate",
  shortTitle: "Return Rate",
  type: "number" as const,
  format: "percent",
};

const weekOf = (day: string, earned: number, returned: number): Rows[number] => ({
  [week.name]: `${day}T00:00:00.000`,
  [revenue.name]: earned,
  [orders.name]: earned / 100,
  [rate.name]: returned,
});

const CURRENT = [weekOf("2026-03-02", 36_200, 0.08), weekOf("2026-03-09", 38_900, 0.11)];

const result = (rows: Rows = CURRENT, previous?: Rows): DatasetResult =>
  resultOf([week, revenue, orders, rate], rows, previous);

const spec = { bars: [revenue.name], lines: [rate.name] };

it("gives its bars, then its lines, each a color of its own", () => {
  const data = comboData({ bars: [revenue.name, orders.name], lines: [rate.name] }, result(), {});
  expect(data?.bars.map((s) => [s.key, s.label, s.color])).toEqual([
    ["s0", "Net Revenue", "var(--chart-1)"],
    ["s1", "Sales Orders", "var(--chart-2)"],
  ]);
  expect(data?.lines.map((s) => [s.key, s.label, s.color])).toEqual([
    ["s2", "Return Rate", "var(--chart-3)"],
  ]);
  expect(data?.time).toBe(true);
  expect(data?.rows.map(({ s0, s1, s2 }) => [s0, s1, s2])).toEqual([
    [36_200, 362, 0.08],
    [38_900, 389, 0.11],
  ]);
});

it("leaves the comparison period out", () => {
  const data = comboData(spec, result(CURRENT, [weekOf("2026-02-16", 30_000, 0.2)]), {});
  expect(data?.series.map((s) => s.comparisonKey)).toEqual([undefined, undefined]);
  expect(Object.keys(data?.rows[0] ?? {})).toEqual(["date", "label", "s0", "s1"]);
});

it("names and formats a bar or a line as the chart sets", () => {
  const set = {
    ...spec,
    labels: { [rate.name]: "Returned" },
    format: { decimals: 0 },
    formats: { [rate.name]: { decimals: 1 } },
  };
  const data = comboData(set, result(), {});
  expect(data?.bars[0]?.format).toEqual({ decimals: 0 });
  expect(data?.lines[0]).toMatchObject({ label: "Returned", format: { decimals: 1 } });
});

it("is a table when a second dimension would split its measures", () => {
  const split: DatasetResult = { ...result(), columns: [week, channel, revenue, rate] };
  expect(comboData(spec, split, {}, [week.name, channel.name])).toBeNull();
});
