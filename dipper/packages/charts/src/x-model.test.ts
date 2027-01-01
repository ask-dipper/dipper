import { scaleLinear } from "@visx/scale";
import { describe, expect, it } from "bun:test";
import {
  bands,
  bucketTimeX,
  categoryX,
  dateOf,
  distinctKeys,
  nearestIndex,
  numberOf,
  numberX,
  rowBandX,
  spanNumberX,
} from "./x-model.ts";

import { resolveDateFormat } from "./chart-formatters.ts";

it("keeps category keys stable and distinguishes repeated labels", () => {
  expect(distinctKeys(["East", "West", "East", "East"])).toEqual([
    "East",
    "West",
    "East#1",
    "East#2",
  ]);
});

it("labels quarterly categories by quarter and distinguishes dates in different years", () => {
  for (const [dates, expected] of [
    [
      [new Date(2026, 0, 1), new Date(2026, 3, 1)],
      ["Q1", "Q2"],
    ],
    [
      [new Date(2025, 1, 2), new Date(2026, 1, 2)],
      ["Feb 2025", "Feb 2026"],
    ],
  ] as const) {
    const formatter = resolveDateFormat(
      dates.map((date) => ({ date })),
      "date",
    );
    expect(dates.map((date) => formatter.format(date))).toEqual([...expected]);
  }
});

const rows = [{ v: 0 }, { v: 1 }, { v: 4 }, { v: 10 }];
const value = (row: Record<string, unknown>): number => numberOf(row["v"]);

describe("a chart's x", () => {
  it("places a number x by its value, not its place in order", () => {
    const x = numberX(scaleLinear({ domain: [0, 10], range: [0, 100] }), value);
    expect(rows.map(x.at)).toEqual([0, 10, 40, 100]);
  });

  it("gives each category a band and places it in the band's middle", () => {
    const keys = rows.map((row) => String(row.v));
    const x = categoryX(bands(keys, 400, 0), (row) => String(row["v"]));
    expect(rows.map(x.at)).toEqual([50, 150, 250, 350]);
  });

  it("finds the row nearest a pixel, the left one at a tie", () => {
    const x = numberX(scaleLinear({ domain: [0, 10], range: [0, 100] }), value);
    expect([-5, 4, 5, 6, 24, 26, 90, 200].map((px) => nearestIndex(x, rows, px))).toEqual([
      0, 0, 0, 1, 1, 2, 3, 3,
    ]);
    expect(nearestIndex(x, [], 10)).toBe(-1);
  });

  it("spans a number x from its smallest value to its largest, and a single value around it", () => {
    expect(spanNumberX(rows, value, [0, 100]).scale.domain()).toEqual([0, 10]);
    expect(spanNumberX([{ v: 3 }], value, [0, 100]).scale.domain()).toEqual([2, 4]);
    expect(spanNumberX([], value, [0, 100]).scale.domain()).toEqual([0, 1]);
  });

  it("gives rows with the same name a band each", () => {
    const same = [{ price: "$130" }, { price: "$130" }, { price: "$140" }];
    const x = rowBandX(same, 300);
    const [first = 0, second = 0, third = 0] = same.map(x.at);
    expect(second - first).toBeCloseTo(x.scale.step());
    expect(third - second).toBeCloseTo(x.scale.step());
  });

  it("places each time bucket where a bar chart of the same buckets centers its bar", () => {
    const days: Record<string, unknown>[] = [1, 2, 3].map((day) => ({
      date: new Date(2026, 1, day),
    }));
    const x = bucketTimeX(days, (row) => dateOf(row["date"]), 300);
    const bars = rowBandX(days, 300);
    expect(days.map(x.at).map(Math.round)).toEqual(days.map(bars.at).map(Math.round));
    expect(bucketTimeX([], (row) => dateOf(row["date"]), 300).scale.domain()).toHaveLength(2);
  });
});
