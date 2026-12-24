import { expect, it } from "bun:test";
import { trendOf } from "./trendline.ts";

it("says why points that share one fractional x have no line", () => {
  // The mean of three 0.1s isn't 0.1.
  const points = [1, 2, 3].map((y) => ({ x: 0.1, y }));
  for (const how of ["linear", "logarithmic", "exponential"] as const) {
    expect(trendOf({ how }, points)).toEqual({
      reason: "A trendline needs points at two or more values of x.",
    });
  }
});
