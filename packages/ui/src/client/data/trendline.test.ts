import { describe, expect, it } from "bun:test";
import { trendOf, type Trend, type XY } from "./trendline.ts";

const at = (pairs: readonly (readonly [number, number])[]): XY[] =>
  pairs.map(([x, y]) => ({ x, y }));

function drawn(trend: Trend): readonly XY[] {
  if ("reason" in trend) {
    throw new Error(trend.reason);
  }
  return trend.points;
}

/** The line's y at each of its places, rounded so floating-point noise doesn't show. */
const rounded = (points: readonly XY[]): [number, number][] =>
  points.map(({ x, y }) => [Number(x.toFixed(6)), Number(y.toFixed(6))]);

describe("trendOf", () => {
  it("draws a straight line as a curve on a logarithmic x, evenly spaced across it", () => {
    // y = 1 + 2x exactly.
    const exact = at([
      [1, 3],
      [100, 201],
      [10_000, 20_001],
    ]);
    const places = rounded(drawn(trendOf({ how: "linear" }, exact, { logX: true })));
    expect(places).toHaveLength(49);
    expect(places[0]).toEqual([1, 3]);
    // Halfway across a logarithmic axis from 1 to 10,000 is 100.
    expect(places[24]).toEqual([100, 201]);
    expect(places[48]).toEqual([10_000, 20_001]);
  });

  it("draws a straight line through as many places on a logarithmic y, evenly across x", () => {
    const exact = at([
      [1, 3],
      [3, 7],
    ]);
    const places = rounded(drawn(trendOf({ how: "linear" }, exact, { logY: true })));
    expect(places).toHaveLength(49);
    expect(places[24]).toEqual([2, 5]);
  });

  it("fits a straight line by least squares, drawn between the smallest and largest x", () => {
    // y = 1 + 2x exactly, given out of order.
    const exact = at([
      [3, 7],
      [1, 3],
      [2, 5],
    ]);
    expect(rounded(drawn(trendOf({ how: "linear" }, exact)))).toEqual([
      [1, 3],
      [3, 7],
    ]);
    // Points off the line pull it: the least-squares line of these is y = 2/3 + x/2.
    const scattered = at([
      [0, 1],
      [2, 1],
      [4, 3],
    ]);
    expect(rounded(drawn(trendOf({ how: "linear" }, scattered)))).toEqual([
      [0, 0.666667],
      [4, 2.666667],
    ]);
  });

  it("fits a logarithmic curve through points that follow one", () => {
    const points = [1, 2, 4, 8, 16].map((x) => ({ x, y: 3 + 2 * Math.log(x) }));
    const curve = drawn(trendOf({ how: "logarithmic" }, points));
    expect(curve).toHaveLength(49);
    expect(rounded([curve[0] ?? { x: 0, y: 0 }, curve.at(-1) ?? { x: 0, y: 0 }])).toEqual([
      [1, 3],
      [16, Number((3 + 2 * Math.log(16)).toFixed(6))],
    ]);
    for (const { x, y } of curve) {
      expect(y).toBeCloseTo(3 + 2 * Math.log(x), 9);
    }
  });

  it("fits an exponential curve through points that follow one", () => {
    const points = [0, 1, 2, 3].map((x) => ({ x, y: 5 * Math.exp(0.5 * x) }));
    const curve = drawn(trendOf({ how: "exponential" }, points));
    expect(curve).toHaveLength(49);
    for (const { x, y } of curve) {
      expect(y).toBeCloseTo(5 * Math.exp(0.5 * x), 9);
    }
  });

  it("averages each run of points in x order, at the run's average x", () => {
    const points = at([
      [4, 40],
      [1, 10],
      [2, 30],
      [3, 20],
    ]);
    expect(rounded(drawn(trendOf({ how: "moving_average", window: 2 }, points)))).toEqual([
      [1.5, 20],
      [2.5, 25],
      [3.5, 30],
    ]);
    expect(drawn(trendOf({ how: "moving_average", window: 4 }, points))).toEqual([
      { x: 2.5, y: 25 },
    ]);
  });

  it("covers five points when a moving average names no window", () => {
    const points = [1, 2, 3, 4, 5, 6].map((x) => ({ x, y: x * 10 }));
    expect(drawn(trendOf({ how: "moving_average" }, points))).toEqual([
      { x: 3, y: 30 },
      { x: 4, y: 40 },
    ]);
  });

  it("says why the points have no line", () => {
    const one = at([[1, 2]]);
    const upright = at([
      [1, 2],
      [1, 5],
    ]);
    const TOO_FEW = { reason: "A trendline needs points at two or more values of x." };
    expect(trendOf({ how: "linear" }, one)).toEqual(TOO_FEW);
    expect(trendOf({ how: "linear" }, upright)).toEqual(TOO_FEW);
    expect(trendOf({ how: "exponential" }, upright)).toEqual(TOO_FEW);
    expect(
      trendOf(
        { how: "logarithmic" },
        at([
          [0, 1],
          [2, 3],
        ]),
      ),
    ).toEqual({ reason: "A logarithmic trendline needs every x above zero." });
    expect(
      trendOf(
        { how: "exponential" },
        at([
          [1, -1],
          [2, 3],
        ]),
      ),
    ).toEqual({ reason: "An exponential trendline needs every y above zero." });
    expect(trendOf({ how: "moving_average", window: 3 }, upright)).toEqual({
      reason: "A moving average of 3 points needs at least that many.",
    });
  });
});
