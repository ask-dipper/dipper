// @vitest-environment happy-dom
// Dashed and dotted lines as the charts draw them (concept/apps.md#series-styles).
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComboData } from "../data/combo.ts";
import type { ChartData, ChartSeries } from "../data/series.ts";
import { ComboChart } from "./combo-chart.tsx";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

beforeEach(() => {
  reduceMotion();
  sizeCharts();
  // happy-dom measures no path, and the chart draws no dashes along a path with no length.
  vi.spyOn(SVGGeometryElement.prototype, "getTotalLength").mockReturnValue(100);
});

const column = (name: string) => ({ name, title: name, type: "number" as const, aggType: "sum" });
const actual: ChartSeries = {
  key: "s0",
  label: "Actual",
  column: column("sales.actual"),
  color: "var(--chart-1)",
};
const forecast: ChartSeries = {
  key: "s1",
  label: "Forecast",
  column: column("sales.forecast"),
  color: "var(--chart-2)",
  stroke: "dashed",
};
const target: ChartSeries = {
  key: "s2",
  label: "Target",
  column: column("sales.target"),
  color: "var(--chart-3)",
  stroke: "dotted",
};

const rows = [100, 300, 200].map((value, i) => ({
  date: new Date(2026, 2, 10 + i),
  label: `Mar ${String(10 + i)}, 2026`,
  s0: value,
  s1: value + 50,
  s2: 250,
}));

const data: ChartData = {
  time: true,
  granularity: "day",
  series: [actual, forecast, target],
  rows,
};

/** The colors of the paths drawn with these dashes. */
const dashedIn = (container: Element, dashes: string): (string | null)[] =>
  [...container.querySelectorAll(`path[stroke-dasharray="${dashes}"]`)].map((path) =>
    path.getAttribute("stroke"),
  );

describe("a line chart's dashed and dotted lines", () => {
  it("draws each in its own dashes and color, and leaves the others solid", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    await waitFor(() => {
      expect(dashedIn(container, "7 6")).toEqual(["var(--chart-2)"]);
    });
    expect(dashedIn(container, "0.1 6")).toEqual(["var(--chart-3)"]);
  });

  it("shows them dashed and dotted in the legend", () => {
    render(<SeriesChart kind="line" data={data} />);
    const marks = screen
      .getAllByRole("listitem")
      .map((item) => item.querySelector("[data-mark]")?.getAttribute("data-mark"));
    expect(marks).toEqual(["square", "dashed", "dotted"]);
  });
});

describe("a combo chart's dashed line", () => {
  it("draws the line dashed over a solid halo", async () => {
    const combo: ComboData = {
      time: true,
      granularity: "day",
      series: [actual, forecast],
      bars: [actual],
      lines: [forecast],
      rows,
    };
    const { container } = render(<ComboChart data={combo} />);
    await waitFor(() => {
      expect(dashedIn(container, "7 6")).toEqual(["var(--chart-2)"]);
    });
    const marks = screen
      .getAllByRole("listitem")
      .map((item) => item.querySelector("[data-mark]")?.getAttribute("data-mark"));
    expect(marks).toEqual(["square", "dashed"]);
  });
});
