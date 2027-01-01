import { describe, expect, it } from "bun:test";
import { logDomain, logTicks } from "./log-ticks.ts";

describe("logTicks", () => {
  it("adds 2 and 5 times each power, inside the ends only", () => {
    expect(logTicks([100, 1000], [1, 2, 5])).toEqual([100, 200, 500, 1000]);
    expect(logTicks([30, 400], [1, 2, 5])).toEqual([50, 100, 200]);
    expect(logTicks([0.01, 0.1], [1, 2, 5])).toEqual([0.01, 0.02, 0.05, 0.1]);
  });

  it("has none for ends a logarithmic axis can't have", () => {
    expect(logTicks([0, 100], [1])).toEqual([]);
    expect(logTicks([-10, 100], [1])).toEqual([]);
  });
});

describe("logDomain", () => {
  it("is the powers of ten that hold every value above zero", () => {
    expect(logDomain([12, 480, 48_000])).toEqual([10, 100_000]);
    expect(logDomain([0.012, 0.05])).toEqual([0.01, 0.1]);
    expect(logDomain([-3, 0, 250])).toEqual([100, 1000]);
  });

  it("is a power either side of a lone power of ten, and nothing of no values", () => {
    expect(logDomain([100, 100])).toEqual([10, 1000]);
    expect(logDomain([0, -1])).toBeUndefined();
  });
});
