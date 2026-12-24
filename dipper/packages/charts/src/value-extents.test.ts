import { describe, expect, it } from "bun:test";
import { extentOf, rangeOf, stackExtent } from "./value-extents.ts";

describe("stackExtent", () => {
  it("counts missing values as zero and keeps each side of the stack separate", () => {
    const rows = [
      { a: -4, b: Number.NaN, c: 2, d: -3 },
      { a: 6, b: -1, c: null, d: 5 },
    ];
    expect(stackExtent(rows, ["a", "b", "c", "d"])).toEqual({ min: -7, max: 11 });
  });
});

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

describe("rangeOf", () => {
  it("spans the numbers under its keys alone, without zero", () => {
    const rows = [{ a: 5 }, { a: 9 }, { a: null }];
    expect(rangeOf(rows, ["a"])).toEqual({ min: 5, max: 9 });
    expect(rangeOf(rows, ["b"])).toEqual({ min: 0, max: 0 });
  });

  it("uses the chart's empty range only when every value is missing", () => {
    const empty = { min: 0, max: 100 };
    expect(rangeOf([], ["a"], empty)).toEqual(empty);
    expect(rangeOf([{ a: null }, {}], ["a"], empty)).toEqual(empty);
    expect(rangeOf([{ a: null }, { a: 0 }], ["a"], empty)).toEqual({ min: 0, max: 0 });
    expect(rangeOf([{ a: Number.NaN }, { a: -4 }], ["a"], empty)).toEqual({ min: -4, max: -4 });
  });
});
