import { describe, expect, it } from "bun:test";
import type { ChartSeries } from "./series.ts";
import { drawnExtent, fixedDomain, sharedDomain } from "./y-scale.ts";

const column = { name: "orders.count", title: "Orders", type: "number" as const, aggType: "count" };
const series = (key: string, comparisonKey?: string): ChartSeries => ({
  key,
  label: key,
  column,
  color: "var(--chart-1)",
  ...(comparisonKey === undefined ? {} : { comparisonKey }),
});

const rows = [
  { a: 10, b: -4, a_prev: 30 },
  { a: 20, b: 6, a_prev: 5 },
];

describe("drawnExtent", () => {
  it("spans every value drawn, the comparison period's too, and zero", () => {
    expect(drawnExtent(rows, [series("a", "a_prev")], { stacked: false, levels: [] })).toEqual({
      min: 0,
      max: 30,
    });
    expect(drawnExtent(rows, [series("b")], { stacked: false, levels: [] })).toEqual({
      min: -4,
      max: 6,
    });
  });

  it("spans a stack's totals below and above zero, and no comparison", () => {
    expect(
      drawnExtent(rows, [series("a", "a_prev"), series("b")], { stacked: true, levels: [] }),
    ).toEqual({ min: -4, max: 26 });
  });

  it("keeps reference lines in view", () => {
    expect(drawnExtent(rows, [series("a")], { stacked: false, levels: [50, -2] })).toEqual({
      min: -2,
      max: 50,
    });
  });

  it("compares reference lines with the two sides of each stack, skipping missing values", () => {
    const points = [
      { a: -15, b: 6, c: -5 },
      { a: null, b: 4, c: 7 },
    ];
    const bars = [series("a"), series("b"), series("c")];
    expect(drawnExtent(points, bars, { stacked: true, levels: [-10, 9] })).toEqual({
      min: -20,
      max: 11,
    });
    expect(drawnExtent(points, bars, { stacked: true, levels: [-30, 12] })).toEqual({
      min: -30,
      max: 12,
    });
  });
});

describe("fixedDomain", () => {
  it("fits the extent with headroom, rounded, from zero", () => {
    expect(fixedDomain({ min: 0, max: 87 }, {})).toEqual([0, 100]);
    expect(fixedDomain({ min: -40, max: 87 }, {})).toEqual([-60, 100]);
  });

  it("puts the ends a y_axis sets in place of the fitted ones, exactly", () => {
    expect(fixedDomain({ min: 0, max: 0.37 }, { max: 1 })).toEqual([0, 1]);
    expect(fixedDomain({ min: 0, max: 87 }, { min: 20, max: 95 })).toEqual([20, 95]);
  });

  it("keeps the axis the right way up when a set end is past every value", () => {
    expect(fixedDomain({ min: 0, max: 87 }, { min: 200 })).toEqual([200, 300]);
  });
});

describe("sharedDomain", () => {
  it("covers every chart in a scale, so the larger values draw taller", () => {
    const large = { extent: { min: 0, max: 1_200 } };
    const small = { extent: { min: -10, max: 90 } };
    expect(sharedDomain(large, [small])).toEqual([-200, 1_400]);
    expect(sharedDomain(small, [large])).toEqual([-200, 1_400]);
  });

  it("takes the low and high ends from different charts, including a zero end", () => {
    const low = { min: 0, extent: { min: -50, max: 30 } };
    const high = { max: 100, extent: { min: 0, max: 500 } };
    expect(sharedDomain(low, [high])).toEqual([0, 100]);
    expect(sharedDomain(high, [low])).toEqual([0, 100]);
  });
});
