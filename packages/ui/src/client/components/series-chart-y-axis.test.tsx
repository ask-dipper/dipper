// A chart's y_axis: fixed ends, and a scale shared with the page's other charts, so a chart with
// values ten times another's draws ten times as tall.
import type { AxisEnds, SeriesType, YAxis } from "@dipper/core/browser";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { SharedScalesProvider } from "./shared-scales.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { axisOf } from "../../../test/client/components/value-axis.ts";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

const orders = { type: "number" as const, name: "orders.count", title: "Orders", aggType: "count" };

/** Two weeks of orders, at this many times a base of 100 and 200. */
const weeks = (times: number): ChartData => ({
  time: true,
  series: [{ key: "s0", label: "Orders", column: orders, color: "var(--chart-1)" }],
  rows: [
    { date: new Date(2026, 1, 2), label: "Feb 2, 2026", s0: 100 * times },
    { date: new Date(2026, 1, 9), label: "Feb 9, 2026", s0: 200 * times },
  ],
});

function Chart(props: { id: string; kind: SeriesType; times: number; yAxis?: YAxis }) {
  return (
    <div data-chart={props.id}>
      <SeriesChart id={props.id} kind={props.kind} data={weeks(props.times)} yAxis={props.yAxis} />
    </div>
  );
}

/** Each chart's value axis, by id, as the page draws them side by side. */
async function axesOf(charts: readonly Parameters<typeof Chart>[0][]) {
  const { container } = render(
    <SharedScalesProvider>
      {charts.map((chart) => (
        <Chart key={chart.id} {...chart} />
      ))}
    </SharedScalesProvider>,
  );
  const axes: Record<string, string[]> = {};
  for (const { id } of charts) {
    const chart = container.querySelector(`[data-chart="${id}"]`);
    if (chart === null) {
      throw new Error(`No chart ${id}.`);
    }
    axes[id] = await axisOf(chart);
  }
  return axes;
}

describe("a chart's y_axis", () => {
  it("leaves each chart fitted to its own values without one", async () => {
    const axes = await axesOf([
      { id: "big", kind: "bar", times: 10 },
      { id: "small", kind: "line", times: 1 },
    ]);
    expect(axes["big"]?.[0]).not.toEqual(axes["small"]?.[0]);
  });

  it("includes zero for an area and fits a line to the same negative values", async () => {
    const axes = await axesOf([
      { id: "area", kind: "area", times: -1 },
      { id: "line", kind: "line", times: -1 },
    ]);
    expect(axes["area"]).toContain("0");
    expect(axes["line"]).not.toContain("0");
  });

  it("draws charts sharing a scale on one range, the larger values's", async () => {
    const scale = { scale: "orders" };
    const axes = await axesOf([
      { id: "big", kind: "bar", times: 10, yAxis: scale },
      { id: "small", kind: "line", times: 1, yAxis: scale },
      { id: "apart", kind: "line", times: 1 },
    ]);
    expect(axes["small"]).toEqual(axes["big"]);
    expect(axes["big"]?.[0]).toBe("2K");
    expect(axes["apart"]?.[0]).not.toBe("2K");
  });

  it("sets an end in place of the fitted one, for every chart in its scale", async () => {
    const axes = await axesOf([
      { id: "big", kind: "bar", times: 10, yAxis: { scale: "orders", max: 5000 } },
      { id: "small", kind: "area", times: 1, yAxis: { scale: "orders" } },
      { id: "alone", kind: "line", times: 1, yAxis: { min: 50, max: 250 } },
    ]);
    expect(axes["big"]?.[0]).toBe("5K");
    expect(axes["small"]).toEqual(axes["big"]);
    expect(axes["alone"]?.[0]).toBe("250");
    expect(axes["alone"]?.at(-1)).toBe("50");
  });

  it("applies pinned yAxis and rightAxis on a dual-axis line chart", async () => {
    const rate = {
      type: "number" as const,
      name: "orders.return_rate",
      title: "Return rate",
      format: "percent",
    };
    const dualData: ChartData = {
      time: true,
      series: [
        { key: "s0", label: "Orders", column: orders, color: "var(--chart-1)" },
        { key: "s1", label: "Return rate", column: rate, color: "var(--chart-2)", axis: "right" },
      ],
      rows: [
        { date: new Date(2026, 1, 2), label: "Feb 2, 2026", s0: 100, s1: 0.1 },
        { date: new Date(2026, 1, 9), label: "Feb 9, 2026", s0: 200, s1: 0.3 },
      ],
    };
    const rightAxis: AxisEnds = { min: 0, max: 0.5 };
    const { container } = render(
      <SeriesChart
        id="dual"
        kind="line"
        data={dualData}
        yAxis={{ min: 0, max: 400 }}
        rightAxis={rightAxis}
      />,
    );
    const labels = await axisOf(container);
    expect(labels).toContain("400");
    expect(labels).toContain("50%");
    expect(labels).toContain("0%");
  });
});
