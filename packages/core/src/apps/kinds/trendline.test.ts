import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { Trendline, trendlineProblems } from "@dipper/contracts";

describe("Trendline", () => {
  it("takes each kind of line, and a window", () => {
    for (const how of ["linear", "logarithmic", "exponential", "moving_average"]) {
      expect(Value.Check(Trendline, { how })).toBe(true);
    }
    expect(Value.Check(Trendline, { how: "moving_average", window: 7 })).toBe(true);
  });

  it("refuses another kind, none, and a window that isn't a whole number from 2 to 100", () => {
    expect(Value.Check(Trendline, { how: "polynomial" })).toBe(false);
    expect(Value.Check(Trendline, {})).toBe(false);
    expect(Value.Check(Trendline, { how: "linear", color: "good" })).toBe(false);
    for (const window of [1, 2.5, 101]) {
      expect(Value.Check(Trendline, { how: "moving_average", window })).toBe(false);
    }
  });
});

describe("trendlineProblems", () => {
  it("accepts no trendline, one with no window, and a moving average's window", () => {
    expect(trendlineProblems({ id: "s" })).toEqual([]);
    expect(trendlineProblems({ id: "s", trendline: { how: "linear" } })).toEqual([]);
    expect(trendlineProblems({ id: "s", trendline: { how: "moving_average", window: 7 } })).toEqual(
      [],
    );
  });

  it("refuses a window on a line that isn't a moving average", () => {
    expect(trendlineProblems({ id: "s", trendline: { how: "linear", window: 7 } })).toEqual([
      "s's linear trendline has no window. Remove window, or make it a moving_average.",
    ]);
  });
});
