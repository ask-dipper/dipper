import { describe, expect, it } from "bun:test";
import { alignedAxes, extentOf, fittedAxes, rangeOf } from "./combo-axes.ts";

describe("extentOf", () => {
  it("spans the numbers under its keys, and always zero", () => {
    const rows = [
      { a: 5, b: -2, c: 100 },
      { a: 9, b: null, c: 100 },
    ];
    expect(extentOf(rows, ["a", "b"])).toEqual({ min: -2, max: 9 });
    expect(extentOf(rows, ["a"])).toEqual({ min: 0, max: 9 });
  });
});

describe("alignedAxes", () => {
  it("gives both axes the same number of round steps, so one grid serves both", () => {
    const { left, right } = alignedAxes({ min: 0, max: 44_000 }, { min: 0, max: 0.11 });
    expect(left.ticks).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000]);
    expect(right.ticks).toEqual([0, 0.025, 0.05, 0.075, 0.1, 0.125]);
    expect(left.domain).toEqual([0, 50_000]);
    expect(right.domain).toEqual([0, 0.125]);
  });

  it("leaves a step of room over a value that would sit on the top line", () => {
    const { left, right } = alignedAxes({ min: 0, max: 40_000 }, { min: 0, max: 0.4 });
    expect(left.ticks).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000]);
    expect(right.ticks).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  });

  it("puts zero on the same line when only one side goes below it", () => {
    const { left, right } = alignedAxes({ min: -8000, max: 30_000 }, { min: 0, max: 0.09 });
    expect(left.ticks.indexOf(0)).toBe(right.ticks.indexOf(0));
    expect(left.ticks).toHaveLength(right.ticks.length);
    expect(left.domain[0]).toBeLessThanOrEqual(-8000);
    expect(left.domain[1]).toBeGreaterThanOrEqual(30_000);
    expect(right.domain[1]).toBeGreaterThanOrEqual(0.09);
  });

  it("still gives a side with nothing but zeros an axis", () => {
    const { left, right } = alignedAxes({ min: 0, max: 0 }, { min: 0, max: 12 });
    expect(left.ticks).toHaveLength(right.ticks.length);
    expect(left.domain[1]).toBeGreaterThan(0);
    expect(right.domain[1]).toBeGreaterThanOrEqual(12);
  });

  it.each([
    [120, 1.25],
    [340, 1.25],
    [500, 1.5],
    [730, 1.5],
    [1000, 1.25],
    [4400, 1.25],
    [9000, 1.25],
  ])("keeps a 0–100%% Pareto line at or below 150%% for bar max %i", (barMax, expectedTop) => {
    const { left, right } = alignedAxes({ min: 0, max: barMax }, { min: 0, max: 1 });
    expect(right.domain[1]).toBe(expectedTop);
    expect(right.domain[1]).toBeLessThanOrEqual(1.5);
    expect(left.ticks).toHaveLength(right.ticks.length);
  });

  it("keeps whole-number ticks on small integer counts (0–9)", () => {
    const { left, right } = alignedAxes({ min: 0, max: 9 }, { min: 0, max: 1 });
    expect(left.ticks.every((tick) => Number.isInteger(tick))).toBe(true);
    expect(left.ticks).toHaveLength(right.ticks.length);
  });

  it("pins exact ends and picks the step count that divides pinned axes cleanly", () => {
    const { left, right } = alignedAxes(
      { min: 0, max: 44_000 },
      { min: 0, max: 1 },
      { right: { min: 0, max: 1 } },
    );
    expect(right.domain).toEqual([0, 1]);
    expect(right.ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(left.ticks).toHaveLength(right.ticks.length);
    expect(left.domain[0]).toBe(0);
    expect(left.domain[1]).toBe(50_000);
  });

  it("divides a non-round pinned range evenly when no step count in 3..5 is round", () => {
    const { left, right } = alignedAxes(
      { min: 0, max: 100 },
      { min: 0, max: 7 },
      { right: { min: 0, max: 7 } },
    );
    expect(right.domain).toEqual([0, 7]);
    expect(right.ticks[0]).toBe(0);
    expect(right.ticks.at(-1)).toBe(7);
    expect(left.ticks).toHaveLength(right.ticks.length);
    expect(right.ticks.length).toBeGreaterThanOrEqual(4);
    expect(right.ticks.length).toBeLessThanOrEqual(6);
  });

  it("anchors a single pinned end and steps outward to cover data", () => {
    const { left, right } = alignedAxes(
      { min: 0, max: 44_000 },
      { min: 0.2, max: 0.85 },
      { right: { min: 0 } },
    );
    expect(right.domain[0]).toBe(0);
    expect(right.domain[1]).toBeGreaterThanOrEqual(0.85);
    expect(left.ticks).toHaveLength(right.ticks.length);
  });
});

describe("rangeOf", () => {
  it("spans the numbers under its keys alone, without zero", () => {
    const rows = [{ a: 5 }, { a: 9 }, { a: null }];
    expect(rangeOf(rows, ["a"])).toEqual({ min: 5, max: 9 });
    expect(rangeOf(rows, ["b"])).toEqual({ min: 0, max: 0 });
  });
});

describe("fittedAxes", () => {
  it("fits each axis to its own values, in the same number of round steps", () => {
    const { left, right } = fittedAxes(
      { min: 1_000_000, max: 1_050_000 },
      { min: 0.02, max: 0.03 },
    );
    expect(left.ticks).toEqual([1_000_000, 1_010_000, 1_020_000, 1_030_000, 1_040_000, 1_050_000]);
    expect(right.ticks).toEqual([0.02, 0.022, 0.024, 0.026, 0.028, 0.03]);
    expect(left.domain).toEqual([1_000_000, 1_050_000]);
  });

  it("holds every value, and gives a side with one value an axis", () => {
    const { left, right } = fittedAxes({ min: -7, max: 93 }, { min: 12, max: 12 });
    expect(left.ticks).toHaveLength(right.ticks.length);
    expect(left.domain[0]).toBeLessThanOrEqual(-7);
    expect(left.domain[1]).toBeGreaterThanOrEqual(93);
    expect(right.domain[0]).toBeLessThanOrEqual(12);
    expect(right.domain[1]).toBeGreaterThan(12);
  });

  it("honors pinned bounds on left and right axes while sharing one grid", () => {
    const { left, right } = fittedAxes(
      { min: 20_000, max: 80_000 },
      { min: 0.05, max: 0.35 },
      { left: { min: 0, max: 100_000 }, right: { min: 0, max: 0.5 } },
    );
    expect(left.domain).toEqual([0, 100_000]);
    expect(right.domain).toEqual([0, 0.5]);
    expect(left.ticks).toEqual([0, 20_000, 40_000, 60_000, 80_000, 100_000]);
    expect(right.ticks).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  });

  it("keeps zero on the same grid line when one combo axis is pinned across zero", () => {
    const { left, right } = alignedAxes(
      { min: -10, max: 60 },
      { min: 0, max: 1 },
      { left: { min: -20, max: 80 } },
    );
    expect(left.ticks.indexOf(0)).toBeGreaterThan(0);
    expect(right.ticks.indexOf(0)).toBe(left.ticks.indexOf(0));
  });
});
