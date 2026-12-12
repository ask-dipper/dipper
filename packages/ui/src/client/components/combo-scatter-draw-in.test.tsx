// @vitest-environment happy-dom
// The draw-in of a combo chart and a scatter chart (DESIGN.md, "Motion"): a combo's bars grow as
// its line is uncovered from the left, and a scatter's points fade in. Not with reduced motion on.
import { render, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ComboData } from "../data/combo.ts";
import type { ScatterData } from "../data/scatter.ts";
import { ComboChart } from "./combo-chart.tsx";
import { REVEAL_MS } from "./draw-in.tsx";
import { ScatterChart } from "./scatter-chart.tsx";
import { holdMotion } from "../../../test/client/components/held-motion.ts";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

// A browser lets a fade be cancelled quietly when its chart goes. happy-dom reports each one, a
// frame after the test ends, as a failed promise nobody handled, which fails the run. So in this
// file's window cancelling a fade does nothing.
beforeAll(() => {
  window.Animation.prototype.cancel = () => undefined;
});

beforeEach(() => {
  sizeCharts();
  holdMotion();
});

const number = { type: "number" as const };
const revenue = { ...number, name: "sales.net_revenue", title: "Net revenue" };
const rate = { ...number, name: "sales.return_rate", title: "Return rate" };
const orders = { ...number, name: "orders.count", title: "Orders" };

const bars = [{ key: "s0", label: "Net revenue", column: revenue, color: "var(--chart-1)" }];
const lines = [{ key: "s1", label: "Return rate", column: rate, color: "var(--chart-3)" }];

const combo: ComboData = {
  time: false,
  series: [...bars, ...lines],
  bars,
  lines,
  rows: [
    { date: new Date(2026, 1, 2), label: "Week 1", s0: 20_000, s1: 0.1 },
    { date: new Date(2026, 1, 9), label: "Week 2", s0: 40_000, s1: 0.4 },
  ],
};

const scatter: ScatterData = {
  x: { column: orders },
  y: { column: revenue },
  groups: [{ key: "g0", label: "Online", color: "var(--chart-1)" }],
  rows: [
    { date: new Date(10e7), label: "Throw", x: 10, g0: 200 },
    { date: new Date(50e7), label: "Sham", x: 50, g0: 400 },
  ],
};

/** A size the chart wrote on a mark, in pixels, such as "0px" while it moves or "336" at rest. */
const sizes = (marks: NodeListOf<Element>, side: "width" | "height"): number[] =>
  [...marks].map((mark) => Number.parseFloat(mark.getAttribute(side) ?? ""));

/** The heights of the combo's bars, once it has its size. */
async function barHeights(container: HTMLElement): Promise<number[]> {
  const found = (): NodeListOf<Element> =>
    container.querySelectorAll('rect[fill="var(--chart-1)"]');
  await waitFor(() => {
    expect(found()).toHaveLength(2);
  });
  return sizes(found(), "height");
}

/** The widths of what covers the combo's line. A cover of no width hides it all. */
const lineCovers = (container: HTMLElement): number[] =>
  sizes(container.querySelectorAll(".band-line clipPath rect"), "width");

/** How far each of the scatter's points has faded in, from 0 to 1, once it has its size. */
async function pointsShown(container: HTMLElement): Promise<string[]> {
  await waitFor(() => {
    expect(container.querySelectorAll("svg circle")).toHaveLength(2);
  });
  return [...container.querySelectorAll<SVGElement>("svg circle")].map(
    (point) => point.parentElement?.style.opacity ?? "",
  );
}

describe("a combo chart's draw-in", () => {
  it("grows its bars from the axis while its line is uncovered from the left", async () => {
    const { container } = render(<ComboChart data={combo} />);
    expect(await barHeights(container)).toEqual([0, 0]);
    expect(lineCovers(container)).toEqual([0]);
  });

  it("draws bars and line whole with reduced motion on", async () => {
    reduceMotion();
    const { container } = render(<ComboChart data={combo} />);
    for (const height of await barHeights(container)) {
      expect(height).toBeGreaterThan(0);
    }
    expect(lineCovers(container)).toEqual([]);
  });
});

describe("a scatter chart's draw-in", () => {
  it("fades its points in", async () => {
    const { container } = render(<ScatterChart data={scatter} />);
    expect(await pointsShown(container)).toEqual(["0", "0"]);
  });

  it("lets the browser stagger the fades across the plot from left to right", async () => {
    const { container } = render(<ScatterChart data={scatter} />);
    await pointsShown(container);
    const marks = container.querySelectorAll<SVGElement>(".animate-scatter-in");
    expect(marks).toHaveLength(2);
    const delays = [...marks].map((mark) => Number.parseFloat(mark.style.animationDelay));
    expect(delays[0]).toBeGreaterThanOrEqual(0);
    expect(delays[1]).toBeGreaterThan(delays[0] ?? 0);
    expect(delays[1]).toBeLessThanOrEqual(REVEAL_MS);
  });

  it("shows its points at once with reduced motion on", async () => {
    reduceMotion();
    const { container } = render(<ScatterChart data={scatter} />);
    expect(await pointsShown(container)).not.toContain("0");
    expect(container.querySelector(".animate-scatter-in")).toBeNull();
  });
});
