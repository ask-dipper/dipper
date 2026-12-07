// @vitest-environment happy-dom
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ComboData } from "../data/combo.ts";
import { ComboChart } from "./combo-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

// These tests read the chart as it stands once drawn. Its draw-in has its own
// (combo-scatter-draw-in.test.tsx).
beforeEach(reduceMotion);
beforeEach(sizeCharts);

const number = { type: "number" as const };
const revenue = { ...number, name: "sales.net_revenue", title: "Net revenue", format: "currency" };
const orders = { ...number, name: "sales.orders", title: "Orders" };
const rate = { ...number, name: "sales.return_rate", title: "Return rate", format: "percent" };

const bars = [
  { key: "s0", label: "Net revenue", column: revenue, color: "var(--chart-1)" },
  { key: "s1", label: "Orders", column: orders, color: "var(--chart-2)" },
];
const lines = [{ key: "s2", label: "Return rate", column: rate, color: "var(--chart-3)" }];

const data: ComboData = {
  time: false,
  series: [...bars, ...lines],
  bars,
  lines,
  rows: [
    { date: new Date(2026, 1, 2), label: "Week 1", s0: 20_000, s1: 10_000, s2: 0.1 },
    { date: new Date(2026, 1, 9), label: "Week 2", s0: 40_000, s1: 30_000, s2: 0.4 },
  ],
};

/** The y of each point the path passes through. */
function ysOf(path: Element | undefined): number[] {
  return (path?.getAttribute("d")?.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2);
}

describe("ComboChart", () => {
  it("names every measure in its legend, bars before lines", () => {
    render(<ComboChart data={data} />);
    const items = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual(["Net revenue", "Orders", "Return rate"]);
  });

  it("draws its bars side by side, and its line over them on a scale of its own", async () => {
    const { container } = render(<ComboChart data={data} />);
    const rects = await waitFor(() => {
      const found = [...container.querySelectorAll("rect[fill^='var(--chart-']")];
      expect(found).toHaveLength(4);
      return found;
    });
    const lefts = rects.map((rect) => Number(rect.getAttribute("x")));
    expect(new Set(lefts).size).toBe(4);
    const paths = [...container.querySelectorAll("path.visx-linepath[stroke='var(--chart-3)']")];
    expect(paths).toHaveLength(1);
    // On the bars' scale 0.4 would sit on the zero line. On its own, it is as high as the
    // tallest bar, which is as far up its scale.
    const tallest = Math.min(...rects.map((rect) => Number(rect.getAttribute("y"))));
    expect(Math.min(...ysOf(paths[0]))).toBeCloseTo(tallest);
  });

  it("writes the left axis as its first bar is, and the right axis as its first line", async () => {
    const { container } = render(<ComboChart data={data} />);
    const labels = await waitFor(() => {
      const found = [...container.querySelectorAll("span.text-chart-label")].map(
        (label) => label.textContent,
      );
      expect(found).toContain("20%");
      return found;
    });
    expect(labels).toContain("$40K");
    expect(labels).toContain("0%");
  });

  it("draws one grid for both axes: each right tick sits level with a left one", async () => {
    const uneven = {
      ...data,
      rows: [
        { date: new Date(2026, 1, 2), label: "Week 1", s0: 36_000, s1: 10_000, s2: 0.03 },
        { date: new Date(2026, 1, 9), label: "Week 2", s0: 44_000, s1: 30_000, s2: 0.11 },
      ],
    };
    const { container } = render(<ComboChart data={uneven} />);
    const tops = await waitFor(() => {
      const found = [...container.querySelectorAll<HTMLElement>("span.text-chart-label")]
        .filter((label) => /[$%]/.test(label.textContent))
        .map((label) => ({ text: label.textContent, top: label.style.top }));
      expect(found.some(({ text }) => text.endsWith("%"))).toBe(true);
      return found;
    });
    const level = (unit: RegExp) =>
      tops.filter(({ text }) => unit.test(text)).map(({ top }) => top);
    expect(level(/%/)).toEqual(level(/\$/));
    expect(level(/%/).length).toBeGreaterThan(2);
  });

  it("marks a line in the legend with a line, and a bar with a square", () => {
    render(<ComboChart data={data} />);
    const marks = screen
      .getAllByRole("listitem")
      .map((item) => item.querySelector("span")?.dataset["mark"]);
    expect(marks).toEqual(["square", "square", "line"]);
  });

  it("joins categories with straight segments and a dot on each, since nothing lies between", async () => {
    const { container } = render(<ComboChart data={data} />);
    const path = await waitFor(() => {
      const found = container.querySelector("path.visx-linepath[stroke='var(--chart-3)']");
      expect(found).not.toBeNull();
      return found;
    });
    expect(path?.getAttribute("d")).not.toMatch(/C/);
    expect(container.querySelectorAll("g.band-line circle")).toHaveLength(2);
  });

  it("draws every bar, dot, and name when two categories share a name", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => {
      errors.mockRestore();
    });
    const twin = { ...data.rows[1], date: new Date(2026, 1, 16), label: "Week 1" };
    const { container } = render(<ComboChart data={{ ...data, rows: [...data.rows, twin] }} />);
    await waitFor(() => {
      expect(container.querySelectorAll("g.band-line circle")).toHaveLength(3);
    });
    expect(container.querySelectorAll("rect[fill^='var(--chart-']")).toHaveLength(6);
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
  });

  it("curves a line over time, with no dots", async () => {
    const third = { date: new Date(2026, 1, 16), label: "Week 3", s0: 30_000, s1: 20_000, s2: 0.2 };
    const overTime = { ...data, time: true, rows: [...data.rows, third] };
    const { container } = render(<ComboChart data={overTime} />);
    const path = await waitFor(() => {
      const found = container.querySelector("path.visx-linepath[stroke='var(--chart-3)']");
      expect(found).not.toBeNull();
      return found;
    });
    expect(path?.getAttribute("d")).toMatch(/C/);
    expect(container.querySelectorAll("g.band-line circle")).toHaveLength(0);
  });

  it("says so when the dates hold no data", () => {
    render(<ComboChart data={{ ...data, rows: [] }} />);
    expect(screen.getByText("No data for these dates.")).toBeTruthy();
  });

  it("renders pinned yAxis and rightAxis bounds and clips out-of-range marks", async () => {
    const { container } = render(
      <ComboChart data={data} yAxis={{ min: 0, max: 20_000 }} rightAxis={{ min: 0, max: 0.2 }} />,
    );
    const labels = await waitFor(() => {
      const found = [...container.querySelectorAll("span.text-chart-label")].map(
        (label) => label.textContent,
      );
      expect(found).toContain("20%");
      return found;
    });
    expect(labels).toContain("$20K");
    expect(labels).not.toContain("$40K");
    expect(labels).not.toContain("40%");
    // ChartSvgFrame clips preOverlay marks (bars + line) to the plot bounds when FixedDomains is set.
    expect(container.querySelector("g[clip-path^='url(#']")).not.toBeNull();
  });
});
