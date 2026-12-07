// @vitest-environment happy-dom
import type { Event } from "@dipper/core/browser";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { revenue } from "../../../test/client/components/columns.ts";

// These tests read the chart as it stands once drawn. Its draw-in has its own
// (series-chart-draw-in.test.tsx).
beforeEach(reduceMotion);
beforeEach(sizeCharts);

describe("SeriesChart, horizontal", () => {
  describe("horizontal bars", () => {
    const LONG = "Organic cotton crewneck sweatshirt in heather grey, relaxed fit";
    const currency = { ...revenue, format: "currency" };
    const ranking: ChartData = {
      time: false,
      series: [{ key: "s0", label: "Net Revenue", column: currency, color: "var(--chart-1)" }],
      rows: [
        { date: new Date(2000, 0, 1), label: LONG, s0: 40_000 },
        { date: new Date(2000, 0, 2), label: "Tote bag", s0: 20_000 },
        { date: new Date(2000, 0, 3), label: "Refunded bundle", s0: -5000 },
      ],
    };

    /** Reads a side of the nth drawn bar, once the chart has measured its box. */
    async function drawnBars(
      container: HTMLElement,
    ): Promise<(bar: number, side: "x" | "y" | "width") => number> {
      const bars = await waitFor(() => {
        const rects = [...container.querySelectorAll("rect[fill*='var(--chart-']")];
        expect(rects).toHaveLength(3);
        return rects;
      });
      return (bar, side) => Number(bars[bar]?.getAttribute(side));
    }

    it("draws categories top to bottom in row order, with bars running right from zero", async () => {
      const { container } = render(<SeriesChart kind="bar" data={ranking} horizontal />);
      const bar = await drawnBars(container);
      const [largest, smaller, negative] = [0, 1, 2];
      expect(bar(largest, "y")).toBeLessThan(bar(smaller, "y"));
      expect(bar(smaller, "y")).toBeLessThan(bar(negative, "y"));
      // Bars share the zero line: positive ones start on it, and a negative one ends on it.
      const zero = bar(largest, "x");
      expect(bar(smaller, "x")).toBe(zero);
      expect(bar(largest, "width")).toBeCloseTo(2 * bar(smaller, "width"));
      expect(bar(negative, "x")).toBeLessThan(zero);
      expect(bar(negative, "x") + bar(negative, "width")).toBeCloseTo(zero);
    });

    it("names each category at the left, with the full text on hover", async () => {
      render(<SeriesChart kind="bar" data={ranking} horizontal />);
      const labels = await waitFor(() => {
        const found = screen.getAllByTestId("bar-category-label");
        expect(found).toHaveLength(3);
        return found;
      });
      expect(labels.map((label) => label.textContent)).toEqual([
        LONG,
        "Tote bag",
        "Refunded bundle",
      ]);
      expect(labels[0]?.getAttribute("title")).toBe(LONG);
      const tops = labels.map((label) => Number.parseFloat(label.style.top));
      expect(tops).toEqual(tops.toSorted((a, b) => a - b));
      // Long names leave the bars most of a 400 px card.
      const widths = labels.map((label) => Number.parseFloat(label.style.width));
      expect(Math.max(...widths)).toBeLessThanOrEqual(160);
    });

    it("writes the value axis along the bottom, as a vertical chart writes it up the side", async () => {
      render(<SeriesChart kind="bar" data={ranking} horizontal />);
      const ticks = await waitFor(() => {
        const found = screen.getAllByTestId("bar-value-tick");
        expect(found.length).toBeGreaterThan(1);
        return found;
      });
      expect(ticks.map((tick) => tick.textContent)).toEqual(["$0", "$20K", "$40K"]);
    });

    it("stacks segments right from zero, and negative ones left", async () => {
      const stack: ChartData = {
        time: false,
        series: ["Online", "Wholesale", "Returns"].map((label, index) => ({
          key: `s${String(index)}`,
          label,
          column: revenue,
          color: `var(--chart-${String(index + 1)})`,
        })),
        rows: [{ date: new Date(2026, 1, 16), label: "Feb", s0: 100, s1: 50, s2: -50 }],
      };
      const { container } = render(<SeriesChart kind="stacked_bar" data={stack} horizontal />);
      const bar = await drawnBars(container);
      const [online, wholesale, returns] = [0, 1, 2];
      const zero = bar(online, "x");
      const end = (index: number): number => bar(index, "x") + bar(index, "width");
      // One band holds all three, with a 1px gap between segments on the side nearer zero.
      expect(bar(wholesale, "y")).toBe(bar(online, "y"));
      expect(bar(returns, "y")).toBe(bar(online, "y"));
      expect(bar(wholesale, "x")).toBeCloseTo(end(online) + 1);
      expect(end(returns)).toBeCloseTo(zero);
      // -50 runs as far left of zero as a third of 100 + 50 runs right.
      expect((zero - bar(returns, "x")) / (end(wholesale) - zero)).toBeCloseTo(1 / 3);
    });

    it("draws horizontal 100% stacked bars when percent is true", async () => {
      const stack: ChartData = {
        time: false,
        series: ["Online", "Wholesale", "Retail"].map((label, index) => ({
          key: `s${String(index)}`,
          label,
          column: revenue,
          color: `var(--chart-${String(index + 1)})`,
        })),
        rows: [{ label: "Feb", s0: 100, s1: 200, s2: 100 }],
      };
      const { container } = render(
        <SeriesChart kind="stacked_bar" data={stack} horizontal percent />,
      );
      const bar = await drawnBars(container);
      const totalWidth = bar(0, "width") + bar(1, "width") + bar(2, "width");
      expect(bar(0, "width") / totalWidth).toBeCloseTo(0.25, 1);
      expect(bar(1, "width") / totalWidth).toBeCloseTo(0.5, 1);
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("marks no events, even over time", async () => {
      const sale: Event = {
        id: "sale",
        type: "promotion",
        title: "Sale",
        dates: { start: "2000-01-01", end: "2000-01-02" },
        added: { by: "maya@acme.com", at: "1999-12-01" },
      };
      const dates = {
        match: "in" as const,
        periods: [{ first: "2000-01-01", last: "2000-01-03" }],
      };
      const overTime = { ...ranking, time: true, granularity: "day" };
      const { container } = render(
        <SeriesChart kind="bar" data={overTime} horizontal events={[sale]} dates={dates} />,
      );
      await drawnBars(container);
      expect(container.querySelector("[data-events]")).toBeNull();
    });

    it("leaves a line chart as it is", async () => {
      const { container } = render(<SeriesChart kind="line" data={ranking} horizontal />);
      await waitFor(() => {
        expect(container.querySelector("path.visx-linepath")).not.toBeNull();
      });
      expect(screen.queryByTestId("bar-category-label")).toBeNull();
    });
  });
});
