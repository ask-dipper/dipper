// @vitest-environment happy-dom
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { revenue } from "../../../test/client/components/columns.ts";

beforeEach(sizeCharts);

const data: ChartData = {
  time: true,
  series: [
    {
      key: "s0",
      label: "Online",
      column: revenue,
      color: "var(--chart-1)",
      comparisonKey: "s0_cmp",
    },
    { key: "s1", label: "Wholesale", column: revenue, color: "var(--chart-2)" },
  ],
  rows: [{ date: new Date(2026, 1, 16), label: "Feb 16, 2026", s0: 1, s1: 2, s0_cmp: 3 }],
};

describe("SeriesChart, as areas", () => {
  /** The y of each point on the chart's paths of one class, in the order they are drawn. */
  async function pathYs(container: HTMLElement, selector: string, count: number) {
    const paths = await waitFor(() => {
      const found = [...container.querySelectorAll(selector)];
      expect(found).toHaveLength(count);
      return found;
    });
    return paths.map((path) =>
      (path.getAttribute("d")?.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2),
    );
  }

  /** The plot's height in a 200px box: what the chart's margins leave. */
  const PLOT_HEIGHT = 152;

  describe("an area", () => {
    const weeks = (values: readonly number[]): ChartData => ({
      ...data,
      rows: values.map((value, i) => ({
        date: new Date(2026, 1, 2 + 7 * i),
        label: `Week ${String(i)}`,
        s0: value,
        s1: value / 2,
        s0_cmp: value,
      })),
    });

    it("fills between each series' line and zero in a pale shade of its color", async () => {
      const { container } = render(
        <SeriesChart kind="area" data={weeks([100, 300, 200])} comparisonLabel="Jan 2026" />,
      );
      // The comparison period is a line with no fill.
      await pathYs(container, "path.visx-linepath", 3);
      const [online, wholesale] = await pathYs(container, "path.visx-area", 2);
      // Both areas reach down to zero, the foot of the plot.
      expect(Math.max(...(online ?? []))).toBeCloseTo(PLOT_HEIGHT);
      expect(Math.max(...(wholesale ?? []))).toBeCloseTo(PLOT_HEIGHT);
      const fills = [...container.querySelectorAll("path.visx-area")].map((path) =>
        path.getAttribute("fill"),
      );
      expect(fills).toEqual([
        "color-mix(in oklab, var(--chart-1) 8%, transparent)",
        "color-mix(in oklab, var(--chart-2) 8%, transparent)",
      ]);
      const items = screen.getAllByRole("listitem").map((item) => item.textContent);
      expect(items).toEqual(["Online", "Wholesale", "Online, Jan 2026"]);
    });

    it("fills a lone series more strongly, with no other area to show through it", async () => {
      const alone = { ...weeks([100, 300, 200]), series: data.series.slice(0, 1) };
      const { container } = render(<SeriesChart kind="area" data={alone} />);
      await pathYs(container, "path.visx-area", 1);
      expect(container.querySelector("path.visx-area")?.getAttribute("fill")).toBe(
        "color-mix(in oklab, var(--chart-1) 16%, transparent)",
      );
    });

    it("keeps zero on its y axis when every value is below it", async () => {
      const { container } = render(<SeriesChart kind="area" data={weeks([-100, -300, -200])} />);
      const [online] = await pathYs(container, "path.visx-area", 2);
      const zero = Math.min(...(online ?? []));
      expect(zero).toBeGreaterThanOrEqual(0);
      expect(zero).toBeLessThan(PLOT_HEIGHT / 4);
    });
  });

  describe("a stacked area", () => {
    const stack: ChartData = {
      time: true,
      series: [
        { key: "s0", label: "Online", column: revenue, color: "var(--chart-1)" },
        { key: "s1", label: "Wholesale", column: revenue, color: "var(--chart-2)" },
        { key: "s2", label: "Returns", column: revenue, color: "var(--chart-3)" },
      ],
      rows: [0, 1].map((week) => ({
        date: new Date(2026, 1, 2 + 7 * week),
        label: `Week ${String(week)}`,
        s0: 100,
        s1: 50,
        s2: -50,
      })),
    };

    it("stacks positive series up from zero and negative ones down", async () => {
      const { container } = render(<SeriesChart kind="stacked_area" data={stack} />);
      const [online, wholesale, returns] = await pathYs(container, "path.visx-linepath", 3);
      const [onlineArea, wholesaleArea] = await pathYs(container, "path.visx-area", 3);
      const zero = Math.max(...(onlineArea ?? []));
      const top = (ys: readonly number[] | undefined) => ys?.[0] ?? Number.NaN;
      expect(top(online)).toBeLessThan(zero);
      // Wholesale's band sits on Online's line, and is half as tall.
      expect(Math.max(...(wholesaleArea ?? []))).toBeCloseTo(top(online));
      expect((top(online) - top(wholesale)) / (zero - top(online))).toBeCloseTo(1 / 2);
      // -50 is as tall below zero as 100 + 50 is above, a third.
      expect((top(returns) - zero) / (zero - top(wholesale))).toBeCloseTo(1 / 3);
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("draws the current period only, and names no comparison in its legend", async () => {
      const compared: ChartData = {
        ...stack,
        series: stack.series.map((s) => ({ ...s, comparisonKey: `${s.key}_cmp` })),
        rows: stack.rows.map((row) => ({ ...row, s0_cmp: 90, s1_cmp: 40, s2_cmp: -10 })),
      };
      const { container } = render(
        <SeriesChart kind="stacked_area" data={compared} comparisonLabel="Jan 2026" />,
      );
      await pathYs(container, "path.visx-linepath", 3);
      const items = screen.getAllByRole("listitem").map((item) => item.textContent);
      expect(items).toEqual(["Online", "Wholesale", "Returns"]);
    });

    it("draws an average as plain lines instead, and says why", async () => {
      const average = { ...revenue, title: "Average Order Value", aggType: "number" };
      const loose: ChartData = {
        ...stack,
        series: stack.series.slice(0, 2).map((s) => ({ ...s, column: average })),
      };
      const { container } = render(<SeriesChart kind="stacked_area" data={loose} />);
      const [online, wholesale] = await pathYs(container, "path.visx-linepath", 2);
      // Each line is at its own value: 50 is lower on the plot than 100.
      expect(wholesale?.[0]).toBeGreaterThan(online?.[0] ?? Number.NaN);
      expect(container.querySelectorAll("path.visx-area")).toHaveLength(0);
      expect(screen.getByRole("status").textContent).toBe(
        "Not stacked: Average Order Value isn't a sum or a count, so its parts don't add up.",
      );
    });

    it("normalizes bands to 100% when percent is true, and falls back on negative values", async () => {
      const positive: ChartData = {
        ...stack,
        series: stack.series.slice(0, 2),
        rows: stack.rows.map((row) => ({ ...row, s0: 100, s1: 300 })),
      };
      const { container } = render(<SeriesChart kind="stacked_area" data={positive} percent />);
      const [online, wholesale] = await pathYs(container, "path.visx-linepath", 2);
      const [onlineArea] = await pathYs(container, "path.visx-area", 2);
      const zero = Math.max(...(onlineArea ?? []));
      const onlineTop = online?.[0] ?? Number.NaN;
      const wholesaleTop = wholesale?.[0] ?? Number.NaN;
      expect((zero - onlineTop) / (zero - wholesaleTop)).toBeCloseTo(0.25, 1);
      expect(screen.queryByRole("status")).toBeNull();

      render(<SeriesChart kind="stacked_area" data={stack} percent />);
      expect(screen.getByRole("status").textContent).toBe(
        "Not shown as 100% stacked: negative values can't be shown as shares of a total.",
      );
    });
  });
});
