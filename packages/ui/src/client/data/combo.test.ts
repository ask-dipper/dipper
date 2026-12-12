import type { DatasetResult } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { resultOf } from "../../../stories/sample.ts";
import { comboData } from "./combo.ts";

type Rows = DatasetResult["current"]["rows"];

const week = { name: "sales.happened_at.week", title: "Sales Happened at", type: "time" as const };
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

it("plots only the current weeks, with a color for each bar and line", () => {
  const spec = { bars: [revenue.name, orders.name], lines: [rate.name] };
  const data = comboData(spec, result(), {});
  expect(data?.bars.map((s) => [s.label, s.color])).toEqual([
    ["Net Revenue", "var(--chart-1)"],
    ["Sales Orders", "var(--chart-2)"],
  ]);
  expect(data?.lines.map((s) => [s.label, s.color])).toEqual([["Return Rate", "var(--chart-3)"]]);
  expect(data?.time).toBe(true);
  expect(data?.rows.map((row) => data.series.map(({ key }) => row[key]))).toEqual([
    [36_200, 362, 0.08],
    [38_900, 389, 0.11],
  ]);

  const previous = [weekOf("2026-02-16", 30_000, 0.2)];
  expect(comboData(spec, result(CURRENT, previous), {})).toEqual(data);
});

it("names and formats a bar or a line as the chart sets", () => {
  const set = {
    bars: [revenue.name],
    lines: [rate.name],
    labels: { [rate.name]: "Returned" },
    format: { decimals: 0 },
    formats: { [rate.name]: { decimals: 1 } },
  };
  const data = comboData(set, result(), {});
  expect(data?.bars[0]?.format).toEqual({ decimals: 0 });
  expect(data?.lines[0]).toMatchObject({ label: "Returned", format: { decimals: 1 } });
});
