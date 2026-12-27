import { expect, it } from "bun:test";
import { svgPoint } from "./svg-point.ts";

const chart = (zoom: number) => ({
  clientWidth: 800,
  clientLeft: 0,
  clientTop: 0,
  getBoundingClientRect: () => ({ left: 100, top: 50, width: 800 * zoom }),
});

it("places the pointer in the chart's own pixels", () => {
  expect(svgPoint(chart(1), { clientX: 500, clientY: 250 })).toEqual({ x: 400, y: 200 });
});

it("places it on the same point of a chart zoomed out, as in a window on Home", () => {
  expect(svgPoint(chart(0.8), { clientX: 420, clientY: 210 })).toEqual({ x: 400, y: 200 });
});

it("takes a chart not laid out yet as not zoomed", () => {
  const unsized = { ...chart(0), clientWidth: 0 };
  expect(svgPoint(unsized, { clientX: 110, clientY: 70 })).toEqual({ x: 10, y: 20 });
});
