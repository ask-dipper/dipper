import type { DatasetResult } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { chartData } from "./series.ts";

const columns: DatasetResult["columns"] = [
  { name: "bucket", title: "Bucket", type: "string" },
  { name: "split", title: "Split", type: "string" },
  { name: "value", title: "Value", type: "number" },
];

function dataset(buckets: number, series: number, comparison = false): DatasetResult {
  const rows = Array.from({ length: Math.max(buckets, series) }, (_, i) => ({
    bucket: String(i % buckets),
    split: String(i % series),
    value: i,
  }));
  return {
    columns,
    current: { dates: null, truncated: false, rows },
    comparison: comparison
      ? {
          compare: "previous_period",
          dates: { match: "in", periods: [{ first: "2026-01-01", last: "2026-01-31" }] },
          rows,
          truncated: false,
        }
      : null,
    note: null,
  };
}

it("bounds rendered series, including comparison lines", () => {
  expect(chartData({ y: ["value"] }, dataset(1, 32), {})).not.toBeNull();
  expect(chartData({ y: ["value"] }, dataset(1, 33), {})).toBeNull();
  expect(chartData({ y: ["value"] }, dataset(1, 16, true), {})).not.toBeNull();
  expect(chartData({ y: ["value"] }, dataset(1, 17, true), {})).toBeNull();
});

it("bounds bucket-by-series cells even for sparse input, including comparisons", () => {
  expect(chartData({ y: ["value"] }, dataset(2500, 20), {})).not.toBeNull();
  expect(chartData({ y: ["value"] }, dataset(2501, 20), {})).toBeNull();
  expect(chartData({ y: ["value"] }, dataset(2500, 10, true), {})).not.toBeNull();
  expect(chartData({ y: ["value"] }, dataset(2501, 10, true), {})).toBeNull();
});

it("rejects a 5,000 by 5,000 expansion without reading measure values", () => {
  const source = dataset(5000, 5000);
  for (const row of source.current.rows) {
    Object.defineProperty(row, "value", {
      get: () => {
        throw new Error("Matrix construction started");
      },
    });
  }
  expect(chartData({ y: ["value"] }, source, {})).toBeNull();
});

it("counts every selected measure, not only split values", () => {
  const source = dataset(1, 17);
  const extra = { name: "average", title: "Average", type: "number" as const };
  expect(
    chartData({ y: ["value", "average"] }, { ...source, columns: [...columns, extra] }, {}),
  ).toBeNull();
  const measures = Array.from({ length: 33 }, (_, i) => ({ ...extra, name: `m${String(i)}` }));
  expect(
    chartData({ y: measures.map((m) => m.name) }, { ...source, columns: measures }, {}),
  ).toBeNull();
});
