// Event markers on line and bar charts over time.
import type { Event } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "bun:test";
import type { ChartData } from "../data/series.ts";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

beforeEach(sizeCharts);

// Motion finishes its animations at once, so none is cut off when a test unmounts.
beforeEach(() => {
  const skipped = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  onTestFinished(() => {
    MotionGlobalConfig.skipAnimations = skipped ?? false;
  });
});

const revenue = { name: "orders.net_revenue", title: "Net Revenue", type: "number" as const };

const weeks = ["2026-03-02", "2026-03-09", "2026-03-16"];
const data = (time: boolean): ChartData => ({
  time,
  ...(time ? { granularity: "week" } : {}),
  series: [{ key: "s0", label: "Revenue", column: revenue, color: "var(--chart-1)" }],
  rows: weeks.map((day, i) => ({
    date: new Date(`${day}T00:00:00.000`),
    label: `Week ${String(i + 1)}`,
    s0: 100 + i,
  })),
});
const dates = { match: "in" as const, periods: [{ first: "2026-03-02", last: "2026-03-22" }] };

const SALE: Event = {
  id: "spring-sale",
  type: "promotion",
  title: "Spring sale",
  dates: { start: "2026-03-10", end: "2026-03-13" },
  added: { by: "maya@acme.com", at: "2026-03-01" },
};
const LATER: Event = { ...SALE, id: "later", title: "Later sale", dates: { start: "2026-04-10" } };

/** The marker holding the event, which fails the test until it is drawn. */
function markerOf(container: Element, id: string): Element {
  const marker = container.querySelector(`[data-events~="${id}"]`);
  if (marker === null) {
    throw new Error(`No marker for ${id} yet.`);
  }
  return marker;
}

async function saleIcon(container: Element): Promise<Element> {
  const marker = await waitFor(() => markerOf(container, SALE.id));
  const icon = marker.querySelector('g[style*="cursor"]');
  if (icon === null) {
    throw new Error("The marker has no icon to hover.");
  }
  return icon;
}

async function fan(events: Event[]): Promise<NodeListOf<HTMLElement>> {
  const { container } = render(
    <SeriesChart kind="line" data={data(true)} events={events} dates={dates} />,
  );
  fireEvent.mouseEnter(await saleIcon(container));
  return waitFor(() => {
    const circles = container.querySelectorAll<HTMLElement>("div.rounded-full.shadow-card");
    expect(circles).toHaveLength(events.length);
    return circles;
  });
}

describe("event markers", () => {
  it.each(["line"] as const)(
    "mark a %s chart's events in range, naming each and its days",
    async (kind) => {
      const { container } = render(
        <SeriesChart kind={kind} data={data(true)} events={[SALE, LATER]} dates={dates} />,
      );
      const marker = await waitFor(() => markerOf(container, "spring-sale"));
      expect(marker.querySelector("title")?.textContent).toBe(
        "Spring sale, Promotion · Mar 10 – 13, 2026",
      );
      expect(container.querySelector('[data-events~="later"]')).toBeNull();
    },
  );

  it.each(["line", "bar"] as const)(
    "show their events in the %s chart's tooltip while the pointer is on the icon",
    async (kind) => {
      const { container } = render(
        <SeriesChart kind={kind} data={data(true)} events={[SALE]} dates={dates} />,
      );
      const icon = await saleIcon(container);
      const days = "Promotion · Mar 10 – 13, 2026";
      expect(screen.queryByText(days)).toBeNull();
      fireEvent.mouseEnter(icon);
      expect(await screen.findByText(days)).not.toBeNull();
      expect(screen.queryByText("Spring sale")).not.toBeNull();
      fireEvent.mouseLeave(icon);
      await waitFor(() => {
        expect(screen.queryByText(days)).toBeNull();
      });
    },
  );

  it("shows the day's events at a later hour, then clears them at midnight", async () => {
    reduceMotion();
    const hourly = {
      ...data(true),
      granularity: "hour",
      rows: [22, 23, 24].map((hour) => ({
        date: new Date(2026, 2, 10, hour),
        label: String(hour),
        s0: 900 + hour,
      })),
    };
    const sale = { ...SALE, dates: { start: "2026-03-10" } };
    const { container } = render(<SeriesChart kind="line" data={hourly} events={[sale]} />);
    await saleIcon(container);
    const plot = container.querySelector("svg > g[transform] > rect[fill='transparent']");
    const svg = plot?.closest("svg");
    if (!plot || !svg) {
      throw new Error("No plot to scrub.");
    }
    Object.defineProperties(svg, { clientLeft: { value: 0 }, clientTop: { value: 0 } });
    fireEvent.touchStart(plot, { touches: [{ clientX: 215, clientY: 80 }] });
    expect(await screen.findByText("Spring sale")).toBeTruthy();
    expect(screen.getByText("923")).toBeTruthy();
    fireEvent.touchMove(plot, { touches: [{ clientX: 360, clientY: 80 }] });
    expect(await screen.findByText("924")).toBeTruthy();
    expect(screen.queryByText("Spring sale")).toBeNull();
  });

  it("leave room above the plot for the count on a bucket with several events", async () => {
    const also: Event = { ...SALE, id: "outage", type: "outage", title: "Checkout outage" };
    const { container } = render(
      <SeriesChart kind="line" data={data(true)} events={[SALE, also]} dates={dates} />,
    );
    const marker = await waitFor(() => markerOf(container, "spring-sale"));
    const down = (g: Element | null | undefined): number =>
      Number(/translate\([-\d.]+,\s*([-\d.]+)/.exec(g?.getAttribute("transform") ?? "")?.[1]);
    // The count is the marker's one circle with a radius of 9.
    const count = marker.querySelector('circle[r="9"]');
    const top = down(marker.querySelector("g")) + Number(count?.getAttribute("cy")) - 9;
    // The plot sits this far below the top of the chart, which clips what is drawn above it.
    const room = down(marker.parentElement?.closest("g[transform]"));
    expect(room).toBeGreaterThan(0);
    expect(-top).toBeLessThanOrEqual(room);
  });

  it("fan a bucket's several events out below the markers, over the plot, where no tile clips them", async () => {
    const more: Event[] = ["outage", "launch"].map((id) => ({ ...SALE, id, title: id }));
    const fanned = await fan([SALE, ...more]);
    // How far each has moved from the marker it fanned out of: across, and down.
    const moved = [...fanned].map((circle) => {
      const transform = circle.parentElement?.style.transform ?? "";
      // Motion leaves out a move of nothing.
      const along = (axis: "X" | "Y"): number =>
        Number(new RegExp(String.raw`translate${axis}\(([-\d.e]+)px\)`).exec(transform)?.[1] ?? 0);
      return { x: along("X"), y: along("Y") };
    });
    // In order from left to right, and none above the marker.
    expect(moved.map(({ x }) => Math.sign(Math.round(x)))).toEqual([-1, 0, 1]);
    for (const { y } of moved) {
      expect(y).toBeGreaterThan(0);
    }
  });

  it("open only web links on the individual events in a group", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const items = await fan([
      { ...SALE, link: "https://example.com/sale" },
      { ...SALE, id: "other", title: "Other", link: "mailto:team@example.com" },
    ]);
    fireEvent.click(items.item(1));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(items.item(0));
    expect(open).toHaveBeenCalledWith("https://example.com/sale", "_blank", "noopener,noreferrer");
  });

  it("sit on their bucket on a bar chart", async () => {
    const { container } = render(
      <SeriesChart kind="bar" data={data(true)} events={[SALE]} dates={dates} />,
    );
    const marker = await waitFor(() => markerOf(container, "spring-sale"));
    const x = Number(
      /translate\(([-\d.]+)/.exec(marker.querySelector("g")?.getAttribute("transform") ?? "")?.[1],
    );
    // The second of three bands across a plot about 336 pixels wide.
    expect(x).toBeGreaterThan(112);
    expect(x).toBeLessThan(224);
  });

  it("aren't drawn on a chart whose x axis isn't time", async () => {
    const { container } = render(
      <SeriesChart kind="bar" data={data(false)} events={[SALE]} dates={dates} />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    expect(container.querySelector("[data-events]")).toBeNull();
  });
});
