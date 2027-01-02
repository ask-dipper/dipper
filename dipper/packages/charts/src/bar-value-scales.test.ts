import { expect, it } from "bun:test";
import { computeBarValueScales } from "./bar-value-scales.ts";

const domainOf = (sales: number, stacked: boolean) =>
  computeBarValueScales({
    data: [{ sales }],
    series: [{ dataKey: "sales", stroke: "red", strokeWidth: 0 }],
    children: null,
    innerWidth: 100,
    innerHeight: 100,
    isHorizontal: false,
    stacked,
    fixed: {},
  }).yScale.domain();

it.each([false, true])(
  "ends the axis at zero when every bar is below it, stacked %s",
  (stacked) => {
    expect(domainOf(-50, stacked)).toEqual([-60, 0]);
  },
);
