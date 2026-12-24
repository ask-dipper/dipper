import { expect, it } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { chartData, type DatasetResult } from "@dipper/core/browser";
import { drawChartsWhole } from "../../../test/client/sized-boxes.ts";
import { SeriesChart } from "./series-chart.tsx";

drawChartsWhole();

const COUNT = "orders.count";

/** Order counts by one dimension, as a chart draws them. */
function countsBy(
  x: DatasetResult["columns"][number],
  rows: readonly (readonly [string | number | null, number])[],
) {
  const data = chartData(
    { x: x.name, y: [COUNT] },
    {
      columns: [x, { name: COUNT, type: "number", title: "Orders" }],
      current: {
        dates: null,
        truncated: false,
        rows: rows.map(([value, count]) => ({ [x.name]: value, [COUNT]: count })),
      },
      comparison: null,
      note: null,
    },
    {},
    [x.name],
  );
  if (data === null) {
    throw new Error("The rows don't fit a chart.");
  }
  return data;
}

const WEEK = { name: "orders.shipped_at.week", type: "time", title: "Shipped" } as const;

it("draws a line whole beside a row with no date, and says the row is left out", async () => {
  const data = countsBy(WEEK, [
    ["2026-11-02", 1],
    ["2026-11-09", 2],
    [null, 9],
  ]);
  const { container } = render(<SeriesChart kind="line" data={data} />);
  await screen.findByText("Nov 2, 2026");
  const paths = [...container.querySelectorAll("path")].map((path) => path.getAttribute("d") ?? "");
  expect(paths.filter((d) => d.startsWith("M"))).not.toEqual([]);
  expect(paths.join(" ")).not.toContain("NaN");
  expect(screen.getByRole("status").textContent).toBe("1 row with no date isn't drawn.");
});

it("says why a chart is empty when no row has a date", () => {
  render(<SeriesChart kind="line" data={countsBy(WEEK, [[null, 9]])} />);
  expect(screen.getByRole("status").textContent).toBe("1 row with no date isn't drawn.");
});

it("gives rows whose labels match a bar and a name each", async () => {
  const rate = { name: "orders.rate", type: "number", title: "Rate", format: "percent" } as const;
  const data = countsBy(rate, [
    [0.1001, 3],
    [0.1004, 4],
    [0.2, 5],
  ]);
  const { container, rerender } = render(<SeriesChart kind="bar" data={data} />);
  const placed = (side: string) =>
    [...container.querySelectorAll("rect[data-bar-index]")].map((bar) =>
      Number(bar.getAttribute(side)),
    );
  await waitFor(() => {
    expect(placed("x")).toHaveLength(3);
  });
  expect(new Set(placed("x")).size).toBe(3);
  rerender(<SeriesChart kind="bar" data={data} horizontal />);
  await waitFor(() => {
    expect(screen.getAllByTestId("bar-category-label").map((name) => name.textContent)).toEqual([
      "10%",
      "10%",
      "20%",
    ]);
  });
  await waitFor(() => {
    expect(new Set(placed("y")).size).toBe(3);
  });
});

it("shows the new value in an open tooltip when the data refreshes under a still pointer", async () => {
  const chartOf = (count: number) => (
    <SeriesChart
      kind="line"
      data={countsBy(WEEK, [
        ["2026-11-02", count],
        ["2026-11-09", 400],
      ])}
    />
  );
  const { container, rerender } = render(chartOf(111));
  await screen.findByText("Nov 2, 2026");
  const plot = container.querySelector("svg > g");
  if (plot === null) {
    throw new Error("The chart drew no plot.");
  }
  // The chart takes a touch once it has drawn in. happy-dom can't place a mouse in an SVG.
  await waitFor(() => {
    fireEvent.touchMove(plot, { touches: [{ clientX: 100, clientY: 100 }] });
    expect(screen.queryByText("111")).not.toBeNull();
  });
  rerender(chartOf(222));
  expect(await screen.findByText("222")).toBeTruthy();
  expect(screen.queryByText("111")).toBeNull();
});
