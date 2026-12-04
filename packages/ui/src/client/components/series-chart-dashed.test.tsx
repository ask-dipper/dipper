// @vitest-environment happy-dom
import type { Event } from "@dipper/core/browser";
import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { revenue } from "../../../test/client/components/columns.ts";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

const data: ChartData = {
  time: true,
  granularity: "day",
  series: [
    {
      key: "s0",
      label: "Online",
      column: revenue,
      color: "var(--chart-1)",
      comparisonKey: "s0_cmp",
    },
  ],
  rows: [100, 300, 200].map((value, i) => ({
    date: new Date(2026, 2, 10 + i),
    label: `Mar ${String(10 + i)}, 2026`,
    s0: value,
    s0_cmp: value / 2,
  })),
};

const dates = { match: "in" as const, periods: [{ first: "2026-03-10", last: "2026-03-12" }] };
const SALE: Event = {
  id: "spring-sale",
  type: "promotion",
  title: "Spring sale",
  dates: { start: "2026-03-11", end: "2026-03-11" },
  added: { by: "maya@acme.com", at: "2026-03-01" },
};

/** The comparison line as laid out, and the dashes drawn along it, which are what shows. */
function comparisonLine(container: Element): { laidOut: string | null; dashes: string | null } {
  const dashes = container.querySelector('path[stroke-dasharray="4 4"]');
  if (dashes === null) {
    throw new Error("No dashed line yet.");
  }
  const laidOut = container.querySelectorAll("path.visx-linepath")[1];
  return { laidOut: laidOut?.getAttribute("d") ?? null, dashes: dashes.getAttribute("d") };
}

describe("a line chart's dashed comparison line", () => {
  it("moves with the plot when its events arrive and take room above it", async () => {
    // happy-dom measures no path, and the chart draws no dashes along a path with no length.
    vi.spyOn(SVGGeometryElement.prototype, "getTotalLength").mockReturnValue(100);
    const { container, rerender } = render(<SeriesChart kind="line" data={data} dates={dates} />);
    const before = await waitFor(() => comparisonLine(container));
    expect(before.dashes).toBe(before.laidOut);

    rerender(<SeriesChart kind="line" data={data} dates={dates} events={[SALE]} />);
    await waitFor(() => {
      expect(container.querySelector('[data-events~="spring-sale"]')).not.toBeNull();
    });
    const after = comparisonLine(container);
    expect(after.laidOut).not.toBe(before.laidOut);
    expect(after.dashes).toBe(after.laidOut);
  });
});
