import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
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
