import { describe, expect, it } from "bun:test";
import { fewLogTicks, logDomain, logTicks } from "./log-ticks.ts";

describe("logTicks", () => {
  it("labels each power of ten between the ends", () => {
    expect(logTicks([1, 100_000], [1])).toEqual([1, 10, 100, 1000, 10_000, 100_000]);
    expect(logTicks([0.01, 1], [1])).toEqual([0.01, 0.1, 1]);
  });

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

describe("fewLogTicks", () => {
  it("takes 2 and 5 times each power while they are few enough, then powers alone", () => {
    expect(fewLogTicks([100, 1000], 6)).toEqual([100, 200, 500, 1000]);
    expect(fewLogTicks([1, 1000], 6)).toEqual([1, 10, 100, 1000]);
    expect(fewLogTicks([1, 1e8], 6)).toEqual([1, 100, 10_000, 1e6, 1e8]);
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
