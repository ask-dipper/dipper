// @vitest-environment happy-dom
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ComboData } from "../data/combo.ts";
import type { ScatterData } from "../data/scatter.ts";
import type { ChartData } from "../data/series.ts";
import { ComboChart } from "./combo-chart.tsx";
import { ScatterChart } from "./scatter-chart.tsx";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

// A legend sits above the plot, under the card's title, so cards side by side keep their x-axes
// level however many lines their legends wrap to.
beforeEach(() => {
  reduceMotion();
  sizeCharts();
});

const number = { type: "number" as const };
const revenue = { ...number, name: "sales.net_revenue", title: "Net revenue" };
const orders = { ...number, name: "sales.orders", title: "Orders" };
const one = { key: "s0", label: "Online", column: revenue, color: "var(--chart-1)" };
const two = { key: "s1", label: "Wholesale", column: orders, color: "var(--chart-2)" };
const rows = [
  { date: new Date(2026, 1, 2), label: "Week 1", s0: 1, s1: 2 },
  { date: new Date(2026, 1, 9), label: "Week 2", s0: 3, s1: 4 },
];

const series: ChartData = { time: true, series: [one, two], rows };
const combo: ComboData = { time: true, series: [one, two], bars: [one], lines: [two], rows };
const scatter: ScatterData = {
  x: { column: orders },
  y: { column: revenue },
  groups: [
    { key: "g0", label: "Online", color: "var(--chart-1)" },
    { key: "g1", label: "Wholesale", color: "var(--chart-2)" },
  ],
  rows: [
    { date: new Date(1), label: "A", x: 1, g0: 2 },
    { date: new Date(2), label: "B", x: 2, g1: 3 },
  ],
};

const charts: [string, ReactNode][] = [
  ["a series chart", <SeriesChart key="series" kind="line" data={series} />],
  ["a combo chart", <ComboChart key="combo" data={combo} />],
  ["a scatter chart", <ScatterChart key="scatter" data={scatter} />],
];

describe("chart legends", () => {
  it.each(charts)("put the legend of %s above its plot", async (_, chart) => {
    const { container } = render(chart);
    const plot = await waitFor(() => {
      const found = container.querySelector("svg");
      expect(found).not.toBeNull();
      return found;
    });
    const legend = screen.getByRole("list");
    expect(plot === null ? 0 : legend.compareDocumentPosition(plot)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});
