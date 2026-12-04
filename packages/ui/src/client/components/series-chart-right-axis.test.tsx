// @vitest-environment happy-dom
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

// These tests read the chart as it stands once drawn.
beforeEach(reduceMotion);
beforeEach(sizeCharts);

const number = { type: "number" as const };
const revenue = { ...number, name: "sales.net_revenue", title: "Net revenue", format: "currency" };
const rate = { ...number, name: "sales.return_rate", title: "Return rate", format: "percent" };

const left = { key: "s0", label: "Net revenue", column: revenue, color: "var(--chart-1)" };
const right = { key: "s1", label: "Return rate", column: rate, color: "var(--chart-2)" };

const rows = [
  { date: new Date(2026, 1, 2), label: "Feb 2, 2026", s0: 20_000, s1: 0.1 },
  { date: new Date(2026, 1, 9), label: "Feb 9, 2026", s0: 40_000, s1: 0.4 },
];

const data: ChartData = {
  time: true,
  series: [left, { ...right, axis: "right" }],
  rows,
};

/** The y of each point the path passes through. */
function ysOf(path: Element | undefined): number[] {
  return (path?.getAttribute("d")?.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2);
}

/** The chart's two lines once drawn: the first series', then the second's. */
async function linesOf(container: HTMLElement): Promise<Element[]> {
  return waitFor(() => {
    const paths = ["var(--chart-1)", "var(--chart-2)"].flatMap((color) => [
      ...container.querySelectorAll(`path.visx-linepath[stroke='${color}']`),
    ]);
    expect(paths).toHaveLength(2);
    return paths;
  });
}

/** The value axes' labels, and how far down each sits, once one reads as `sample`. */
async function ticksOf(container: HTMLElement, sample: RegExp) {
  return waitFor(() => {
    const found = [...container.querySelectorAll<HTMLElement>("span.text-chart-label")]
      .filter((label) => /[$%]/.test(label.textContent))
      .map((label) => ({ text: label.textContent, top: label.style.top }));
    expect(found.some(({ text }) => sample.test(text))).toBe(true);
    return found;
  });
}

describe("SeriesChart, with a right axis", () => {
  it("draws a line named for the right axis on a scale of its own", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    const [revenueLine, rateLine] = await linesOf(container);
    // On revenue's scale a rate of 0.4 would sit far below revenue's largest value. On its own,
    // fitted to the rates, it is near as high.
    expect(Math.min(...ysOf(rateLine))).toBeLessThan(Math.min(...ysOf(revenueLine)) + 50);
  });

  it("shares one scale between its lines when none is on the right", async () => {
    const { container } = render(
      <SeriesChart kind="line" data={{ ...data, series: [left, right] }} />,
    );
    const [revenueLine, rateLine] = await linesOf(container);
    expect(Math.min(...ysOf(rateLine))).toBeGreaterThan(Math.min(...ysOf(revenueLine)) + 50);
  });

  it("writes each axis as its first measure is, the right one level with the left", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    const ticks = await ticksOf(container, /^20%$/);
    const written = ticks.map(({ text }) => text);
    expect(written.some((text) => /^\$40(\.0)?K$/.test(text))).toBe(true);
    expect(written).toContain("10%");
    const level = (unit: RegExp) =>
      ticks.filter(({ text }) => unit.test(text)).map(({ top }) => top);
    expect(level(/%/)).toEqual(level(/\$/));
    expect(level(/%/).length).toBeGreaterThan(2);
  });

  it("says in its legend which line is read off the right axis", () => {
    render(<SeriesChart kind="line" data={data} />);
    const items = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual(["Net revenue", "Return rate (right axis)"]);
  });

  it("keeps one axis for a type that isn't a line chart", async () => {
    const { container } = render(<SeriesChart kind="bar" data={data} />);
    const ticks = await ticksOf(container, /^\$40/);
    expect(ticks.some(({ text }) => text.endsWith("%"))).toBe(false);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Net revenue",
      "Return rate",
    ]);
  });

  it("keeps an area chart's lines on its one scale", async () => {
    const { container } = render(<SeriesChart kind="area" data={data} />);
    const [revenueLine, rateLine] = await linesOf(container);
    expect(Math.min(...ysOf(rateLine))).toBeGreaterThan(Math.min(...ysOf(revenueLine)) + 50);
  });
});
