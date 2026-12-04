// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { formatTick } from "../data/format.ts";
import type { ScatterData } from "../data/scatter.ts";
import { ScatterChart, tooltipRows } from "./scatter-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

// These tests read the chart as it stands once drawn. Its draw-in has its own
// (combo-scatter-draw-in.test.tsx).
beforeEach(reduceMotion);
beforeEach(sizeCharts);

const orders = { name: "orders.count", title: "Orders", type: "number" as const };
const revenue = {
  name: "orders.net_revenue",
  title: "Net Revenue",
  type: "number" as const,
  format: "currency",
};

const online = { key: "g0", label: "Online", color: "var(--chart-1)" };
const wholesale = { key: "g1", label: "Wholesale", color: "var(--chart-2)" };

const data: ScatterData = {
  x: { column: orders },
  y: { column: revenue },
  groups: [online, wholesale],
  rows: [
    { date: new Date(10e7), label: "Throw · Online", x: 10, g0: 200 },
    { date: new Date(30e7), label: "Quilt · Wholesale", x: 30, g1: 900 },
    { date: new Date(50e7), label: "Sham · Online", x: 50, g0: 400 },
  ],
};

describe("ScatterChart", () => {
  it("draws a point per row and labels both axes in their own formats", async () => {
    const { container } = render(<ScatterChart data={data} />);
    await waitFor(() => {
      expect(container.querySelectorAll("svg circle")).toHaveLength(3);
    });
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Net Revenue by Orders, 3 points",
    );
    await waitFor(() => {
      // Node versions write a compact amount differently, so the tick formatter says what to expect.
      expect(screen.getByText(formatTick(400, revenue.format))).toBeTruthy();
      expect(screen.getByText("20")).toBeTruthy();
    });
  });

  it("names the groups when there are two or more", () => {
    render(<ScatterChart data={data} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Online",
      "Wholesale",
    ]);
    cleanup();
    render(<ScatterChart data={{ ...data, groups: [online] }} />);
    expect(screen.queryAllByRole("listitem")).toEqual([]);
  });

  it("spaces a logarithmic x by powers of ten, and still writes the actual values", async () => {
    const wide: ScatterData = {
      ...data,
      logX: true,
      rows: [
        { label: "Sham · Online", x: 10, g0: 200 },
        { label: "Throw · Online", x: 100, g0: 400 },
        { label: "Quilt · Wholesale", x: 1000, g1: 900 },
      ],
    };
    const { container } = render(<ScatterChart data={wide} />);
    await waitFor(() => {
      expect(container.querySelectorAll("svg circle")).toHaveLength(3);
    });
    const at = [...container.querySelectorAll("svg circle")]
      .map((circle) => Number(circle.getAttribute("cx")))
      .toSorted((a, b) => a - b);
    // Ten times as many is the same step across, wherever it starts.
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeCloseTo((at[2] ?? 0) - (at[1] ?? 0), 5);
    expect(at[1]).toBeGreaterThan(at[0] ?? 0);
    await waitFor(() => {
      expect(screen.getByText("10")).toBeTruthy();
      expect(screen.getByText("100")).toBeTruthy();
      expect(screen.getByText(formatTick(1000, undefined))).toBeTruthy();
    });
    expect(screen.getByText("Orders (log scale)")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Net Revenue by Orders, 3 points, logarithmic x axis",
    );
    expect(tooltipRows(wide, wide.rows[2] ?? {}).map((row) => row.value)).toEqual([
      "1,000",
      "$900",
    ]);
  });

  it("spaces a logarithmic y by powers of ten, labelled and ruled at each", async () => {
    const tall: ScatterData = {
      ...data,
      logY: true,
      groups: [online],
      rows: [
        { label: "Sham", x: 10, g0: 20 },
        { label: "Throw", x: 30, g0: 200 },
        { label: "Quilt", x: 50, g0: 2000 },
      ],
    };
    const { container } = render(<ScatterChart data={tall} />);
    await waitFor(() => {
      expect(container.querySelectorAll("svg circle")).toHaveLength(3);
    });
    const at = [...container.querySelectorAll("svg circle")].map((circle) =>
      Number(circle.getAttribute("cy")),
    );
    // Ten times as much is the same step up, wherever it starts.
    expect((at[0] ?? 0) - (at[1] ?? 0)).toBeCloseTo((at[1] ?? 0) - (at[2] ?? 0), 5);
    expect(at[0]).toBeGreaterThan(at[1] ?? 0);
    await waitFor(() => {
      for (const value of [10, 100, 1000, 10_000]) {
        expect(screen.getByText(formatTick(value, revenue.format))).toBeTruthy();
      }
    });
    expect(screen.getByText("Net Revenue (log scale)")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Net Revenue by Orders, 3 points, logarithmic y axis",
    );
  });

  it("says why its x axis isn't logarithmic", () => {
    const note = "The x axis isn't logarithmic: Orders has a value at or below zero.";
    render(<ScatterChart data={{ ...data, note }} />);
    expect(screen.getByRole("status").textContent).toBe(note);
    expect(screen.getByText("Orders")).toBeTruthy();
  });

  it("says when no row has both values", () => {
    render(<ScatterChart data={{ ...data, rows: [] }} />);
    expect(screen.getByText("No points with both values.")).toBeTruthy();
  });

  const NEUTRAL = "var(--theme-neutral)";
  const mark = (key: string, value: number, text: string) => ({
    key,
    value,
    text,
    hint: `${text} (hint)`,
    color: NEUTRAL,
  });

  it("draws a reference line across the plot for y and up it for x, each with its text", async () => {
    const overlays = {
      x: [mark("x0", 40, "Busy day 40"), mark("x1", 20, "Median 20")],
      y: [mark("y0", 600, "Target $600")],
    };
    const { container } = render(<ScatterChart data={data} overlays={overlays} />);
    await waitFor(() => {
      expect(container.querySelectorAll("line[data-reference-line]")).toHaveLength(2);
    });
    const [busy, median] = [...container.querySelectorAll("line[data-reference-line]")];
    // Each x line runs the plot's height at its own x, the larger value further right.
    expect(busy?.getAttribute("x1")).toBe(busy?.getAttribute("x2"));
    expect(busy?.getAttribute("y1")).toBe("0");
    expect(Number(busy?.getAttribute("x1"))).toBeGreaterThan(Number(median?.getAttribute("x1")));
    // Their texts sit on rows of their own, so they can't overlap.
    const rows = [...container.querySelectorAll("text[data-reference-label]")].map((text) =>
      text.getAttribute("y"),
    );
    expect(new Set(rows).size).toBe(2);
    // The y line is a series chart's: one line across the plot.
    const across = container.querySelector(".chart-reference-area line");
    expect(across?.getAttribute("y1")).toBe(across?.getAttribute("y2"));
    expect(screen.getByText("Busy day 40")).toBeTruthy();
    expect(screen.getByText("Median 20")).toBeTruthy();
    expect(screen.getByText("Target $600")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Net Revenue by Orders, 3 points, Busy day 40 (hint), Median 20 (hint), Target $600 (hint)",
    );
  });

  it("stretches the x axis to keep a reference line past the points in view", async () => {
    const overlays = { x: [mark("x0", 200, "Goal 200")], y: [] };
    const { container } = render(<ScatterChart data={data} overlays={overlays} />);
    await waitFor(() => {
      expect(container.querySelector("line[data-reference-line]")).toBeTruthy();
    });
    // The plot is 400 wide less its margins: the line at 200 is inside it, right of every point.
    const line = Number(container.querySelector("line[data-reference-line]")?.getAttribute("x1"));
    const points = [...container.querySelectorAll("svg circle")].map((c) =>
      Number(c.getAttribute("cx")),
    );
    expect(line).toBeLessThanOrEqual(400 - 56 - 16);
    expect(line).toBeGreaterThan(Math.max(...points));
    await waitFor(() => {
      expect(screen.getByText("200")).toBeTruthy();
    });
  });

  it("draws the trendline through its places, and names it for a screen reader", async () => {
    const trend = {
      name: "Linear trend",
      points: [
        { x: 10, y: 300 },
        { x: 50, y: 700 },
      ],
    };
    const { container } = render(<ScatterChart data={data} overlays={{ x: [], y: [], trend }} />);
    await waitFor(() => {
      expect(container.querySelector("polyline[data-trendline]")).toBeTruthy();
    });
    const places = (container.querySelector("polyline")?.getAttribute("points") ?? "")
      .split(" ")
      .map((place) => place.split(",").map(Number));
    expect(places).toHaveLength(2);
    const [[fromX = 0, fromY = 0] = [], [toX = 0, toY = 0] = []] = places;
    // It rises to the right: a larger x is further right, a larger y further up.
    expect(toX).toBeGreaterThan(fromX);
    expect(toY).toBeLessThan(fromY);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Net Revenue by Orders, 3 points, linear trend",
    );
  });

  it("says why its trendline isn't drawn", () => {
    const note = "An exponential trendline needs every y above zero.";
    const { container } = render(<ScatterChart data={data} overlays={{ x: [], y: [], note }} />);
    expect(screen.getByRole("status").textContent).toBe(note);
    expect(container.querySelector("polyline")).toBeNull();
  });

  it("writes the hovered point's x and y in its group's color", () => {
    expect(tooltipRows(data, { x: 30, g1: 900 })).toEqual([
      { label: "Orders", color: "var(--chart-2)", value: "30" },
      { label: "Net Revenue", color: "var(--chart-2)", value: "$900" },
    ]);
  });

  it("writes the fields the plot's tooltip adds under x and y", () => {
    const extras = [{ key: "t0", label: "Units" }];
    expect(tooltipRows({ ...data, extras }, { x: 30, g1: 900, t0: "1,204" })).toEqual([
      { label: "Orders", color: "var(--chart-2)", value: "30" },
      { label: "Net Revenue", color: "var(--chart-2)", value: "$900" },
      { label: "Units", color: "", value: "1,204" },
    ]);
  });
});
