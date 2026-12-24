import { expect, it } from "bun:test";
import { computeBarValueScales } from "./bar-value-scales.ts";

/** The value axis' ends for stacked bars of `rows`, each a list of its segments' values. */
function stackedDomain(rows: readonly (readonly [number, number])[], isHorizontal = false) {
  const { yScale } = computeBarValueScales({
    data: rows.map(([a, b]) => ({ a, b })),
    series: ["a", "b"].map((dataKey) => ({ dataKey, stroke: "", strokeWidth: 0 })),
    children: null,
    innerWidth: 400,
    innerHeight: 200,
    isHorizontal,
    stacked: true,
    fixed: {},
  });
  return yScale.domain();
}

it("ends the axis of an all-negative stack at zero", () => {
  const rows = [
    [-500, -300],
    [-200, -100],
  ] as const;
  expect(stackedDomain(rows)).toEqual([-900, 0]);
  expect(stackedDomain(rows, true)).toEqual([-900, 0]);
});

it("gives a stack of zeros an axis to stand on", () => {
  expect(stackedDomain([[0, 0]])).toEqual([0, 120]);
});
