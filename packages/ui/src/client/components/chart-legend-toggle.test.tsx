// A chart's legend leaves series out of the chart and puts them back, shows one alone, and fades
// the others while one is pointed at. No axis changes as it does.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import type { ComboData } from "../data/combo.ts";
import type { ScatterData } from "../data/scatter.ts";
import type { ChartData } from "../data/series.ts";
import { ComboChart } from "./combo-chart.tsx";
import { ScatterChart } from "./scatter-chart.tsx";
import { SeriesChart } from "./series-chart.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { axisOf } from "../../../test/client/components/value-axis.ts";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

const orders = { type: "number" as const, name: "orders.count", title: "Orders", aggType: "count" };
const small = { key: "s0", label: "Returning", column: orders, color: "var(--chart-1)" };
const large = { key: "s1", label: "New", column: orders, color: "var(--chart-2)" };
const rows = [
  { date: new Date(2026, 1, 2), label: "Feb 2, 2026", s0: 10, s1: 700, s0_cmp: 20 },
  { date: new Date(2026, 1, 9), label: "Feb 9, 2026", s0: 30, s1: 900, s0_cmp: 40 },
];
const data: ChartData = { time: true, series: [small, large], rows };

const item = (name: string): HTMLElement => screen.getByRole("button", { name });
const pressed = (name: string): string | null => item(name).getAttribute("aria-pressed");

/** How many of the chart's marks are drawn, once that many are. */
async function drawn(container: Element, marks: string, count: number): Promise<Element[]> {
  return waitFor(() => {
    const found = [...container.querySelectorAll(marks)];
    expect(found).toHaveLength(count);
    return found;
  });
}

const LINES = "path.visx-linepath";
const BARS = "g[class^=bar-series]";

describe("a series chart's legend", () => {
  it("leaves a series out on a click and puts it back on the next, on the same axis", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    await drawn(container, LINES, 2);
    const axis = await axisOf(container);

    fireEvent.click(item("New"));
    await drawn(container, LINES, 1);
    expect(pressed("New")).toBe("false");
    expect(await axisOf(container)).toEqual(axis);

    fireEvent.click(item("New"));
    await drawn(container, LINES, 2);
    expect(await axisOf(container)).toEqual(axis);
  });

  it.each(["bar", "stacked_bar", "area", "stacked_area"] as const)(
    "keeps the axis of a %s chart when its largest series is left out",
    async (kind) => {
      const { container } = render(<SeriesChart kind={kind} data={data} />);
      const axis = await axisOf(container);
      fireEvent.click(item("New"));
      await waitFor(() => {
        expect(pressed("New")).toBe("false");
      });
      expect(await axisOf(container)).toEqual(axis);
    },
  );

  it("settles a stack's other segments onto zero", async () => {
    const { container } = render(<SeriesChart kind="stacked_bar" data={data} />);
    const [, upper] = await drawn(container, BARS, 2);
    const bottom = (bar: Element | null | undefined): number =>
      Number(bar?.getAttribute("y")) + Number(bar?.getAttribute("height"));
    const stacked = bottom(upper?.querySelector("rect"));

    fireEvent.click(item("Returning"));
    const [only] = await drawn(container, BARS, 1);
    expect(bottom(only?.querySelector("rect"))).toBeGreaterThan(stacked);
  });

  it.each(["stacked_bar", "stacked_area"] as const)(
    "keeps a 100%% %s chart on 0%%–100%% and restacks normalized shares on legend toggle",
    async (kind) => {
      const { container } = render(<SeriesChart kind={kind} data={data} percent />);
      const axis = await axisOf(container);
      expect(axis.some((tick) => tick.includes("%"))).toBe(true);
      fireEvent.click(item("Returning"));
      await waitFor(() => {
        expect(pressed("Returning")).toBe("false");
      });
      expect(await axisOf(container)).toEqual(axis);
    },
  );

  it("isolates even a hidden series on double-click and restores all on the next", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    await drawn(container, LINES, 2);
    const doubleClick = (name: string): void => {
      fireEvent.click(item(name));
      fireEvent.click(item(name));
      fireEvent.doubleClick(item(name));
    };

    doubleClick("Returning");
    await drawn(container, LINES, 1);
    expect([pressed("Returning"), pressed("New")]).toEqual(["true", "false"]);

    doubleClick("New");
    expect([pressed("Returning"), pressed("New")]).toEqual(["false", "true"]);

    doubleClick("New");
    await drawn(container, LINES, 2);
  });

  it("keeps the last series shown", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    fireEvent.click(item("New"));
    fireEvent.click(item("Returning"));
    await drawn(container, LINES, 1);
    expect(pressed("Returning")).toBe("true");
  });

  it("leaves out a comparison period apart from its series", async () => {
    const compared = { ...data, series: [{ ...small, comparisonKey: "s0_cmp" }, large] };
    const { container } = render(
      <SeriesChart kind="line" data={compared} comparisonLabel="last period" />,
    );
    await drawn(container, LINES, 3);
    fireEvent.click(item("Returning, last period"));
    await drawn(container, LINES, 2);
    expect(pressed("Returning")).toBe("true");
  });

  it("fades the other series while one is pointed at", async () => {
    const { container } = render(<SeriesChart kind="line" data={data} />);
    const lines = await drawn(container, LINES, 2);
    const opacities = (): (string | null | undefined)[] =>
      lines.map((line) => line.parentElement?.getAttribute("opacity"));
    expect(opacities()).toEqual(["1", "1"]);

    fireEvent.pointerEnter(item("Returning"));
    await waitFor(() => {
      expect(opacities()).toEqual(["1", "0.2"]);
    });
    fireEvent.pointerLeave(item("Returning"));
    await waitFor(() => {
      expect(opacities()).toEqual(["1", "1"]);
    });
  });

  it("follows a hidden series by name across reordered, replaced, and single-series data", async () => {
    const email = (key: string) => ({
      key,
      label: "Email",
      splitValue: "Email",
      column: orders,
      color: "var(--chart-1)",
    });
    const paid = (key: string) => ({
      key,
      label: "Paid",
      splitValue: "Paid",
      column: orders,
      color: "var(--chart-2)",
    });
    const wholesale = (key: string) => ({
      key,
      label: "Wholesale",
      splitValue: "Wholesale",
      column: orders,
      color: "var(--chart-3)",
    });
    const splitData = (
      series: ChartData["series"],
      chartRows: ChartData["rows"] = rows,
    ): ChartData => ({ time: true, series, rows: chartRows });

    const { container, rerender } = render(
      <SeriesChart kind="line" data={splitData([email("s0"), paid("s1")])} />,
    );
    await drawn(container, LINES, 2);

    fireEvent.click(item("Email"));
    await drawn(container, LINES, 1);
    expect([pressed("Email"), pressed("Paid")]).toEqual(["false", "true"]);

    // Reordered: Paid moves into s0, Email moves into s1. Choice follows Email.
    rerender(<SeriesChart kind="line" data={splitData([paid("s0"), email("s1")])} />);
    await drawn(container, LINES, 1);
    expect([pressed("Paid"), pressed("Email")]).toEqual(["true", "false"]);

    // Replaced: Email is gone, Paid is at s0 and Wholesale is at s1. Both show.
    rerender(<SeriesChart kind="line" data={splitData([paid("s0"), wholesale("s1")])} />);
    await drawn(container, LINES, 2);
    expect([pressed("Paid"), pressed("Wholesale")]).toEqual(["true", "true"]);

    // Single series (both an unhidden series and the previously hidden Email): never blank.
    rerender(<SeriesChart kind="line" data={splitData([wholesale("s0")])} />);
    await drawn(container, LINES, 1);
    expect(screen.queryByRole("button")).toBeNull();

    rerender(<SeriesChart kind="line" data={splitData([email("s0")])} />);
    await drawn(container, LINES, 1);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows every remaining series when all of them were previously hidden", async () => {
    const channel = (key: string, name: string, slot: number) => ({
      key,
      label: name,
      splitValue: name,
      column: orders,
      color: `var(--chart-${String(slot)})`,
    });
    const threeRows = [
      { date: new Date(2026, 1, 2), label: "Feb 2, 2026", s0: 10, s1: 20, s2: 30 },
      { date: new Date(2026, 1, 9), label: "Feb 9, 2026", s0: 15, s1: 25, s2: 35 },
    ];
    const { container, rerender } = render(
      <SeriesChart
        kind="line"
        data={{
          time: true,
          series: [channel("s0", "Email", 1), channel("s1", "Paid", 2), channel("s2", "Direct", 3)],
          rows: threeRows,
        }}
      />,
    );
    await drawn(container, LINES, 3);
    fireEvent.click(item("Email"));
    fireEvent.click(item("Paid"));
    await drawn(container, LINES, 1);

    // Direct disappears, leaving only the two hidden series: both show instead of a blank chart.
    rerender(
      <SeriesChart
        kind="line"
        data={{
          time: true,
          series: [channel("s0", "Email", 1), channel("s1", "Paid", 2)],
          rows,
        }}
      />,
    );
    await drawn(container, LINES, 2);
    expect([pressed("Email"), pressed("Paid")]).toEqual(["true", "true"]);

    // Clicking Email now hides Email and keeps Paid shown.
    fireEvent.click(item("Email"));
    await drawn(container, LINES, 1);
    expect([pressed("Email"), pressed("Paid")]).toEqual(["false", "true"]);
  });
});

describe("a combo chart's legend", () => {
  const combo: ComboData = {
    time: true,
    series: [small, large],
    bars: [small],
    lines: [large],
    rows,
  };

  it("hides the line without changing either axis or the space for bars", async () => {
    const { container } = render(<ComboChart data={combo} />);
    await drawn(container, "g.band-line", 1);
    const axis = await axisOf(container);
    const barWidth = () => Number(container.querySelector(`${BARS} rect`)?.getAttribute("width"));
    const width = barWidth();
    expect(width).toBeGreaterThan(0);
    fireEvent.click(item("New"));
    await drawn(container, "g.band-line", 0);
    expect(await axisOf(container)).toEqual(axis);
    expect(barWidth()).toBe(width);
  });

  it("follows a hidden measure when measures are reordered", async () => {
    const revenue = { type: "number" as const, name: "orders.revenue", title: "Revenue" };
    const rate = { type: "number" as const, name: "orders.return_rate", title: "Return rate" };
    const rev = (key: string) => ({
      key,
      label: "Revenue",
      column: revenue,
      color: "var(--chart-1)",
    });
    const ord = (key: string) => ({
      key,
      label: "Orders",
      column: orders,
      color: "var(--chart-2)",
    });
    const ret = (key: string) => ({
      key,
      label: "Return rate",
      column: rate,
      color: "var(--chart-3)",
    });
    const comboRows = [
      { date: new Date(2026, 1, 2), label: "Feb 2, 2026", s0: 100, s1: 20, s2: 0.1 },
      { date: new Date(2026, 1, 9), label: "Feb 9, 2026", s0: 140, s1: 30, s2: 0.2 },
    ];
    const first: ComboData = {
      time: true,
      series: [rev("s0"), ord("s1"), ret("s2")],
      bars: [rev("s0"), ord("s1")],
      lines: [ret("s2")],
      rows: comboRows,
    };
    const reordered: ComboData = {
      time: true,
      series: [ord("s0"), rev("s1"), ret("s2")],
      bars: [ord("s0"), rev("s1")],
      lines: [ret("s2")],
      rows: comboRows,
    };

    const { container, rerender } = render(<ComboChart data={first} />);
    await drawn(container, BARS, 2);
    fireEvent.click(item("Revenue"));
    await drawn(container, BARS, 1);
    expect([pressed("Revenue"), pressed("Orders")]).toEqual(["false", "true"]);

    rerender(<ComboChart data={reordered} />);
    await drawn(container, BARS, 1);
    expect([pressed("Orders"), pressed("Revenue")]).toEqual(["true", "false"]);
  });
});

describe("a scatter plot's legend", () => {
  const scatter: ScatterData = {
    x: { column: orders },
    y: { column: orders },
    groups: [
      { key: "g0", label: "Online", color: "var(--chart-1)" },
      { key: "g1", label: "Wholesale", color: "var(--chart-2)" },
    ],
    rows: [
      { date: new Date(1), label: "A", x: 1, g0: 2 },
      { date: new Date(2), label: "B", x: 2, g0: 5 },
      { date: new Date(3), label: "C", x: 40, g1: 900 },
    ],
  };

  it("leaves a group out, with its points' places unchanged", async () => {
    const { container } = render(<ScatterChart data={scatter} />);
    const places = (): string[] =>
      [...container.querySelectorAll("circle")].map(
        (dot) => `${dot.getAttribute("cx") ?? ""},${dot.getAttribute("cy") ?? ""}`,
      );
    await drawn(container, "circle", 3);
    const before = places();
    const axis = await axisOf(container);

    fireEvent.click(item("Wholesale"));
    await drawn(container, "circle", 2);
    expect(places()).toEqual(before.slice(0, 2));
    expect(await axisOf(container)).toEqual(axis);
  });

  it("follows a hidden group by name across reordered, replaced, and single-group data", async () => {
    const { container, rerender } = render(<ScatterChart data={scatter} />);
    await drawn(container, "circle", 3);

    fireEvent.click(item("Online"));
    await drawn(container, "circle", 1);
    expect([pressed("Online"), pressed("Wholesale")]).toEqual(["false", "true"]);

    // Reordered: Wholesale moves to g0, Online moves to g1. Choice stays with Online.
    rerender(
      <ScatterChart
        data={{
          ...scatter,
          groups: [
            { key: "g0", label: "Wholesale", color: "var(--chart-2)" },
            { key: "g1", label: "Online", color: "var(--chart-1)" },
          ],
          rows: [
            { date: new Date(1), label: "A", x: 1, g1: 2 },
            { date: new Date(2), label: "B", x: 2, g1: 5 },
            { date: new Date(3), label: "C", x: 40, g0: 900 },
          ],
        }}
      />,
    );
    await drawn(container, "circle", 1);
    expect([pressed("Wholesale"), pressed("Online")]).toEqual(["true", "false"]);

    // Replaced: Online is gone, Wholesale at g0 and Retail at g1. Both show.
    rerender(
      <ScatterChart
        data={{
          ...scatter,
          groups: [
            { key: "g0", label: "Wholesale", color: "var(--chart-2)" },
            { key: "g1", label: "Retail", color: "var(--chart-3)" },
          ],
        }}
      />,
    );
    await drawn(container, "circle", 3);
    expect([pressed("Wholesale"), pressed("Retail")]).toEqual(["true", "true"]);

    // Single group (the previously hidden Online): no legend, points still drawn.
    rerender(
      <ScatterChart
        data={{
          ...scatter,
          groups: [{ key: "g0", label: "Online", color: "var(--chart-1)" }],
          rows: [
            { date: new Date(1), label: "A", x: 1, g0: 2 },
            { date: new Date(2), label: "B", x: 2, g0: 5 },
          ],
        }}
      />,
    );
    await drawn(container, "circle", 2);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
