// @vitest-environment happy-dom
// A line chart and a bar chart of the same buckets, at the same width, put each bucket at the same
// x: a line's points sit in the middle of the bands a bar chart draws its bars in.
import type { Event, SeriesType } from "@dipper/core/browser";
import { render, waitFor } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

beforeEach(sizeCharts);

beforeEach(() => {
  const skipped = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  onTestFinished(() => {
    MotionGlobalConfig.skipAnimations = skipped ?? false;
  });
});

const revenue = { name: "orders.net_revenue", title: "Net Revenue", type: "number" as const };

/** Twelve weeks, from Mar 2, 2026, each labeled by its first day. */
const weeks = Array.from({ length: 12 }, (_, i) => new Date(2026, 2, 2 + 7 * i));
const data: ChartData = {
  time: true,
  granularity: "week",
  series: [{ key: "s0", label: "Revenue", column: revenue, color: "var(--chart-1)" }],
  rows: weeks.map((date, i) => ({
    date,
    label: date.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    s0: 100 + i,
  })),
};
const dates = { match: "in" as const, periods: [{ first: "2026-03-02", last: "2026-05-24" }] };

/** One event in the first week, one in the sixth, and one in the last. */
const events: Event[] = ["2026-03-04", "2026-04-08", "2026-05-20"].map((start, i) => ({
  id: `e${String(i)}`,
  type: "launch",
  title: `Launch ${String(i)}`,
  dates: { start },
  added: { by: "maya@acme.com", at: "2026-03-01" },
}));

/** The x of each event's marker, in event order. Fails until all are drawn. */
function markerXs(container: Element): number[] {
  return events.map(({ id }) => {
    const group = container.querySelector(`[data-events~="${id}"] g[transform]`);
    const match = /translate\(([-\d.]+)/.exec(group?.getAttribute("transform") ?? "");
    if (match?.[1] === undefined) {
      throw new Error(`No marker for ${id} yet.`);
    }
    return Number(match[1]);
  });
}

/** Each x-axis label and where it sits, by its text. Fails until the axis is drawn. */
function axisLabels(container: Element): Map<string, number> {
  const labels = new Map<string, number>();
  for (const span of container.querySelectorAll("span.text-chart-label")) {
    const left = span.parentElement?.style.left ?? "";
    const text = span.textContent;
    if (text !== "" && left !== "") {
      labels.set(text, Number.parseFloat(left));
    }
  }
  if (labels.size === 0) {
    throw new Error("No axis labels yet.");
  }
  return labels;
}

async function drawn(kind: SeriesType) {
  const { container, unmount } = render(
    <SeriesChart kind={kind} data={data} events={events} dates={dates} />,
  );
  const marks = await waitFor(() => markerXs(container));
  const labels = await waitFor(() => axisLabels(container));
  unmount();
  return { marks, labels };
}

describe("line and bar charts of the same buckets", () => {
  it.each(["line", "area", "stacked_area"] as const)(
    "put a %s chart's event markers where the bar chart's are",
    async (kind) => {
      const bar = await drawn("bar");
      const other = await drawn(kind);
      other.marks.forEach((x, i) => {
        expect(x).toBeCloseTo(bar.marks[i] ?? Number.NaN, 1);
      });
    },
  );

  it.each(["line", "area"] as const)(
    "label the same buckets in the same places on a %s chart's x axis",
    async (kind) => {
      const bar = await drawn("bar");
      const other = await drawn(kind);
      expect([...other.labels.keys()]).toEqual([...bar.labels.keys()]);
      for (const [label, x] of other.labels) {
        expect(x).toBeCloseTo(bar.labels.get(label) ?? Number.NaN, 1);
      }
    },
  );
});
