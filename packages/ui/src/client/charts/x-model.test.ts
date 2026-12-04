import { scaleLinear } from "@visx/scale";
import { describe, expect, it } from "vitest";
import {
  bands,
  bucketTimeX,
  categoryX,
  dateOf,
  nearestIndex,
  numberOf,
  numberX,
  spanNumberX,
} from "./x-model.ts";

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

  it("places each time bucket where a bar chart of the same buckets centers its bar", () => {
    const days: Record<string, unknown>[] = [1, 2, 3].map((day) => ({
      date: new Date(2026, 1, day),
    }));
    const x = bucketTimeX(days, (row) => dateOf(row["date"]), 300);
    const keys = new Map(days.map((row, index) => [row, String(index)]));
    const bars = categoryX(bands([...keys.values()], 300), (row) => keys.get(row) ?? "");
    expect(days.map(x.at).map(Math.round)).toEqual(days.map(bars.at).map(Math.round));
    expect(bucketTimeX([], (row) => dateOf(row["date"]), 300).scale.domain()).toHaveLength(2);
  });
});
