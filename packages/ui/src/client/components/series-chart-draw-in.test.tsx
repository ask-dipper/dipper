// A series chart's draw-in (DESIGN.md, "Motion"): a line is uncovered from the left and bars grow
// from the axis, once on a page, and not at all with reduced motion on.
import { Line, LineChart } from "@dipper/charts";
import { act, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "bun:test";
import { stubGlobal } from "../../../../../scripts/test/stubs.ts";
import type { ChartData } from "../data/series.ts";
import { DrawnProvider, DrawnScope, REVEAL_MS } from "./draw-in.tsx";
import { SeriesChart } from "./series-chart.tsx";
import { holdMotion } from "../../../test/client/components/held-motion.ts";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { revenue } from "../../../test/client/components/columns.ts";

beforeEach(() => {
  sizeCharts();
  holdMotion();
});

const data: ChartData = {
  time: true,
  series: [{ key: "s0", label: "Online", column: revenue, color: "var(--chart-1)" }],
  rows: [1, 2, 3].map((day) => ({
    date: new Date(2026, 1, day),
    label: `Feb ${String(day)}, 2026`,
    s0: day * 10,
  })),
};

/** A size the chart wrote on a mark, in pixels, such as "0px" while it moves or "336" at rest. */
const sizes = (marks: NodeListOf<Element>, side: "width" | "height"): number[] =>
  [...marks].map((mark) => Number.parseFloat(mark.getAttribute(side) ?? ""));

/** The widths of what covers the chart's marks. A cover of no width hides them all. */
const covers = (container: HTMLElement): number[] =>
  sizes(container.querySelectorAll("clipPath rect"), "width");

/** The heights of the chart's bars. */
const bars = (container: HTMLElement): number[] =>
  sizes(container.querySelectorAll('rect[fill="var(--chart-1)"]'), "height");

/** The chart's line, once the chart has its size. */
async function line(container: HTMLElement): Promise<void> {
  await waitFor(() => {
    expect(container.querySelector('path[stroke="var(--chart-1)"]')).not.toBeNull();
  });
}

async function drawnBars(container: HTMLElement): Promise<number[]> {
  await waitFor(() => {
    expect(bars(container)).toHaveLength(3);
  });
  return bars(container);
}

describe("a series chart's draw-in", () => {
  it("uncovers a line from the left", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    await line(container);
    expect(covers(container)).toContain(0);
  });

  it("lets the pointer in only after the current draw-in finishes", async () => {
    const chart = (ms: number) => (
      <LineChart data={data.rows} animationDuration={ms}>
        <Line dataKey="s0" stroke="var(--chart-1)" />
      </LineChart>
    );
    const { container, rerender } = render(chart(0));
    await line(container);
    const cursor = () => container.querySelector<SVGGElement>("svg > g")?.style.cursor;
    expect(cursor()).toBe("crosshair");
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    rerender(chart(100));
    expect(cursor()).toBe("default");
    rerender(chart(200));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(cursor()).toBe("default");
    rerender(chart(200));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(cursor()).toBe("crosshair");
    rerender(chart(100));
    expect(cursor()).toBe("default");
    rerender(chart(0));
    expect(cursor()).toBe("crosshair");
  });

  it("lets the browser grow the bars in order, within one draw-in", async () => {
    stubGlobal("CSS", { ...CSS, supports: () => true });
    const { container } = render(<SeriesChart kind="bar" data={data} />);
    expect(await drawnBars(container)).toEqual([0, 0, 0]);
    const marks = [...container.querySelectorAll<SVGRectElement>("rect.animate-bar-in")];
    expect(marks).toHaveLength(3);
    const delays = marks.map(({ style }) => Number.parseFloat(style.animationDelay));
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBeGreaterThan(0);
    expect(delays[2]).toBeGreaterThan(delays[1] ?? 0);
    for (const { style } of marks) {
      const end =
        Number.parseFloat(style.animationDuration) + Number.parseFloat(style.animationDelay);
      expect(end).toBeLessThanOrEqual(REVEAL_MS);
      expect(Number.parseFloat(style.getPropertyValue("--bar-height"))).toBeGreaterThan(0);
    }
  });

  it("still animates bars when the browser cannot animate SVG geometry with CSS", async () => {
    stubGlobal("CSS", { ...CSS, supports: () => false });
    const { container } = render(<SeriesChart kind="bar" data={data} />);
    expect(await drawnBars(container)).toEqual([0, 0, 0]);
    expect(container.querySelector(".animate-bar-in")).toBeNull();
  });

  it("draws a line and bars whole with reduced motion on", async () => {
    reduceMotion();
    const { container, rerender } = render(<SeriesChart kind="line" data={data} />);
    await line(container);
    expect(covers(container)).not.toContain(0);
    rerender(<SeriesChart kind="bar" data={data} />);
    for (const height of await drawnBars(container)) {
      expect(height).toBeGreaterThan(0);
    }
  });

  it("draws bars whole when the chart comes back, as after its dataset loads again", async () => {
    const page = (chart: ReactNode): ReactNode => <DrawnProvider>{chart}</DrawnProvider>;
    const chart = <SeriesChart id="by_day" kind="bar" data={data} />;
    const { container, rerender, unmount } = render(page(chart));
    expect(await drawnBars(container)).toEqual([0, 0, 0]);
    rerender(page(<SeriesChart id="by_day" kind="bar" data={{ ...data }} />));
    expect(await drawnBars(container)).toEqual([0, 0, 0]);
    rerender(page(null));
    rerender(page(chart));
    for (const height of await drawnBars(container)) {
      expect(height).toBeGreaterThan(0);
    }

    unmount();
    expect(await drawnBars(render(page(chart)).container)).toEqual([0, 0, 0]);
  });

  it("draws the same chart afresh in a different answer", async () => {
    const answer = (id: string) => (
      <DrawnProvider>
        <DrawnScope key={id} id={id}>
          <SeriesChart id="orders" kind="bar" data={data} />
        </DrawnScope>
      </DrawnProvider>
    );
    const { container, rerender } = render(answer("first"));
    expect(await drawnBars(container)).toEqual([0, 0, 0]);
    rerender(answer("second"));
    expect(await drawnBars(container)).toEqual([0, 0, 0]);
  });
});
