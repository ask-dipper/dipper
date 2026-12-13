import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { revenue } from "../../../test/client/components/columns.ts";

// These tests read the chart as it stands once drawn. Its draw-in has its own
// (series-chart-draw-in.test.tsx).
beforeEach(reduceMotion);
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

const first = { label: "Online", column: revenue, color: "var(--chart-1)" };

describe("SeriesChart", () => {
  it("names each series, and the comparison period of each series that has one", () => {
    render(<SeriesChart kind="line" data={data} comparisonLabel="Feb 2 – Feb 15, 2026" />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Online",
      "Wholesale",
      "Online, Feb 2 – Feb 15, 2026",
    ]);
  });

  it("never draws a line below zero between buckets of 0", async () => {
    const rows = [0, 0, 600, 0, 0].map((value, i) => ({
      date: new Date(2026, 1, 2 + 7 * i),
      label: `Week ${String(i)}`,
      s0: value,
      s0_cmp: value,
    }));
    const { container } = render(
      <SeriesChart kind="line" data={{ ...data, series: data.series.slice(0, 1), rows }} />,
    );
    const lines = await waitFor(() => {
      const paths = [...container.querySelectorAll("path.visx-linepath")];
      expect(paths).toHaveLength(2);
      return paths;
    });
    for (const line of lines) {
      const ys = (line.getAttribute("d")?.match(/-?[\d.]+/g) ?? [])
        .map(Number)
        .filter((_, i) => i % 2);
      const zero = ys[0] ?? Number.NaN;
      expect(Math.max(...ys)).toBeLessThanOrEqual(zero);
    }
  });

  it("says so when the dates hold no data", () => {
    render(<SeriesChart kind="bar" data={{ ...data, rows: [] }} />);
    expect(screen.getByText("No data for these dates.")).toBeTruthy();
  });

  describe("reference lines", () => {
    const rows = [100, 300, 200].map((value, i) => ({
      date: new Date(2026, 1, 2 + 7 * i),
      label: `Week ${String(i)}`,
      s0: value,
    }));
    const one: ChartData = { time: true, series: [{ ...first, key: "s0" }], rows };

    /** The y of each reference line the chart draws, and of the plot's top and bottom. */
    async function drawn(container: HTMLElement, count: number) {
      const lines = await waitFor(() => {
        const found = [...container.querySelectorAll(".chart-reference-line")];
        expect(found).toHaveLength(count);
        return found;
      });
      const plot = container.querySelector("svg g > rect[fill='transparent']");
      return {
        ys: lines.map((line) => Number(line.getAttribute("y1"))),
        colors: lines.map((line) => line.getAttribute("stroke")),
        height: Number(plot?.getAttribute("height")),
      };
    }

    it.each(["line", "bar"] as const)(
      "keeps a preset line above the data inside a %s chart's plot",
      async (kind) => {
        const { container } = render(
          <SeriesChart kind={kind} data={one} referenceLines={[{ value: 900, label: "Target" }]} />,
        );
        const { ys, colors, height } = await drawn(container, 1);
        expect(ys[0]).toBeGreaterThanOrEqual(0);
        // 900 of an axis that ends at or just over it is in the plot's top third: the axis grew.
        expect(ys[0]).toBeLessThan(height / 3);
        expect(colors).toEqual(["var(--theme-neutral)"]);
        const text = container.querySelector("[data-reference-line='0']");
        expect(text?.textContent).toContain("Target 900");
      },
    );

    it("draws lines at both fixed bounds and leaves out levels beyond them", async () => {
      const { container } = render(
        <SeriesChart
          kind="line"
          data={one}
          yAxis={{ min: 0, max: 400 }}
          referenceLines={[{ value: -10 }, { value: 0 }, { value: 400 }, { value: 410 }]}
        />,
      );
      const { ys, height } = await drawn(container, 2);
      expect(ys).toEqual([height, 0]);
    });

    it("draws the median of its values, in the series' color, between its extremes", async () => {
      const { container } = render(
        <SeriesChart kind="line" data={one} referenceLines={[{ how: "median" }]} />,
      );
      const { ys, colors, height } = await drawn(container, 1);
      // 200 of an axis from 0 to about 300.
      expect(ys[0]).toBeGreaterThan(height * 0.2);
      expect(ys[0]).toBeLessThan(height * 0.5);
      expect(colors).toEqual(["var(--chart-1)"]);
      expect(container.querySelector("[data-reference-line='0-s0']")?.textContent).toContain(
        "Median 200",
      );
    });

    it("draws no average of part of the rows", async () => {
      const { container } = render(
        <SeriesChart
          kind="line"
          data={one}
          referenceLines={[{ how: "average" }, { value: 150 }]}
          truncated
        />,
      );
      const { colors } = await drawn(container, 1);
      expect(colors).toEqual(["var(--theme-neutral)"]);
    });

    it("draws none on a chart that sets none", async () => {
      const { container } = render(<SeriesChart kind="line" data={one} />);
      await waitFor(() => {
        expect(container.querySelectorAll("path.visx-linepath")).toHaveLength(1);
      });
      expect(container.querySelector(".chart-reference-line")).toBeNull();
    });
  });

  describe("a stacked bar", () => {
    const stack: ChartData = {
      time: false,
      series: [
        { key: "s0", label: "Online", column: revenue, color: "var(--chart-1)" },
        { key: "s1", label: "Wholesale", column: revenue, color: "var(--chart-2)" },
        { key: "s2", label: "Returns", column: revenue, color: "var(--chart-3)" },
      ],
      rows: [{ date: new Date(2026, 1, 16), label: "Feb", s0: 100, s1: 50, s2: -50 }],
    };

    const NOWHERE = { top: Number.NaN, bottom: Number.NaN };

    /** The top and bottom edge of the bars the chart draws, in the order of their series. */
    async function bars(container: HTMLElement, count: number) {
      const rects = await waitFor(() => {
        const found = [...container.querySelectorAll("rect[fill^='var(--chart-']")];
        expect(found).toHaveLength(count);
        return found;
      });
      const edges = rects.map((rect) => {
        const top = Number(rect.getAttribute("y"));
        return { top, bottom: top + Number(rect.getAttribute("height")) };
      });
      return (index: number) => edges[index] ?? NOWHERE;
    }

    it("stacks positive segments up from zero and negative ones down", async () => {
      const { container } = render(<SeriesChart kind="stacked_bar" data={stack} />);
      const bar = await bars(container, 3);
      const [online, wholesale, returns] = [bar(0), bar(1), bar(2)];
      const zero = online.bottom;
      // A 1px gap sits between segments, on the side nearer zero.
      expect(wholesale.bottom).toBeCloseTo(online.top - 1);
      expect(returns.top).toBeCloseTo(zero);
      // -50 is as tall below zero as 100 + 50 is above, a third.
      expect((returns.bottom - zero) / (zero - wholesale.top)).toBeCloseTo(1 / 3);
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("draws the current period only, and names no comparison in its legend", async () => {
      const compared: ChartData = {
        ...stack,
        series: stack.series.map((s) => ({ ...s, comparisonKey: `${s.key}_cmp` })),
        rows: stack.rows.map((row) => ({ ...row, s0_cmp: 90, s1_cmp: 40, s2_cmp: -10 })),
      };
      const { container } = render(
        <SeriesChart kind="stacked_bar" data={compared} comparisonLabel="Jan 2026" />,
      );
      await bars(container, 3);
      const items = screen.getAllByRole("listitem").map((item) => item.textContent);
      expect(items).toEqual(["Online", "Wholesale", "Returns"]);
    });

    it("draws an average side by side instead, and says why", async () => {
      const average = { ...revenue, title: "Average Order Value", aggType: "number" };
      const loose: ChartData = {
        ...stack,
        series: stack.series.slice(0, 2).map((s) => ({ ...s, column: average })),
      };
      const { container } = render(<SeriesChart kind="stacked_bar" data={loose} />);
      const bar = await bars(container, 2);
      expect(bar(1).bottom).toBeCloseTo(bar(0).bottom);
      expect(screen.getByRole("status").textContent).toBe(
        "Not stacked: Average Order Value isn't a sum or a count, so its parts don't add up.",
      );
    });

    it("normalizes buckets to 100% when percent is true, and falls back on negative values", async () => {
      const positive: ChartData = {
        ...stack,
        series: stack.series.slice(0, 2),
        rows: [
          { date: new Date(2026, 1, 16), label: "Feb 16", s0: 100, s1: 300 },
          { date: new Date(2026, 1, 23), label: "Feb 23", s0: 0, s1: 0 },
        ],
      };
      const { container } = render(<SeriesChart kind="stacked_bar" data={positive} percent />);
      const bar = await bars(container, 4);
      // In Feb 16, Online is 25% and Wholesale is 75% of the bucket height.
      const onlineHeight = bar(0).bottom - bar(0).top;
      const wholesaleHeight = bar(2).bottom - bar(2).top;
      expect(wholesaleHeight / (onlineHeight + wholesaleHeight)).toBeCloseTo(0.75, 1);
      expect(screen.queryByRole("status")).toBeNull();

      // With negative values, percent: true falls back to a regular stack with a note.
      render(<SeriesChart kind="stacked_bar" data={stack} percent />);
      expect(screen.getByRole("status").textContent).toBe(
        "Not shown as 100% stacked: negative values can't be shown as shares of a total.",
      );
    });
  });
});
