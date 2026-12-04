import { describe, expect, it } from "vitest";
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
    expect(left.ticks).toEqual([0, 20_000, 40_000, 60_000]);
    expect(right.ticks).toEqual([0, 0.05, 0.1, 0.15]);
    expect(left.domain).toEqual([0, 60_000]);
    expect(right.domain).toEqual([0, 0.15]);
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
});
