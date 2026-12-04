// @vitest-environment happy-dom
import type { App, DatasetResult } from "@dipper/core/browser";
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReadyProvider } from "../data/ready.tsx";
import { THEME } from "../../../test/client/fake-api.ts";
import { PageProvider } from "../page.ts";
import { QueryView } from "../view/query-view.tsx";
import { ComponentView } from "./kinds/component.tsx";
import { pageOf } from "../../../test/client/components/page.tsx";

const table = vi.fn(({ result }: { result: DatasetResult }) => (
  <table aria-label={`${String(result.current.rows.length)} rows`} />
));
vi.mock("./data-table.tsx", () => ({
  DataTable: (props: { result: DatasetResult }) => table(props),
}));
vi.mock("./series-chart.tsx", () => ({ SeriesChart: () => <div>Chart drawn</div> }));

const columns: DatasetResult["columns"] = [
  { name: "bucket", title: "Bucket", type: "string" },
  ...Array.from({ length: 33 }, (_, i) => ({
    name: `m${String(i)}`,
    title: `Measure ${String(i)}`,
    type: "number" as const,
  })),
];
const result: DatasetResult = {
  columns,
  current: { dates: null, rows: [{ bucket: "A", m0: 7 }], truncated: true },
  comparison: {
    compare: "previous_period",
    dates: { match: "in", periods: [{ first: "2026-01-01", last: "2026-01-31" }] },
    rows: [{ bucket: "A", m0: 3 }],
    truncated: false,
  },
  note: null,
};

it.each(["line"] as const)(
  "uses original rows for an oversized app %s and reports ready without an SVG",
  async (type) => {
    const component = {
      id: "chart",
      type,
      dataset: "totals",
      x: "bucket",
      y: columns.slice(1).map((c) => c.name),
    };
    const app: App = {
      id: "sales",
      title: "Sales",
      datasets: { totals: { dimensions: ["bucket"], measures: component.y } },
      layout: { fill: component },
    };
    const page = pageOf(app, { totals: result });
    const report = vi.fn();
    const view = render(
      <ReadyProvider value={report}>
        <PageProvider value={page}>
          <ComponentView component={component} />
        </PageProvider>
      </ReadyProvider>,
    );
    expect(await screen.findByRole("table")).toBeDefined();
    expect(screen.getByRole("status").textContent).toContain("Only current-period rows");
    expect(screen.getByRole("table")).toBeDefined();
    expect(table.mock.calls.at(-1)?.[0].result).toBe(result);
    expect(screen.getByText(/Showing the first 10,000 rows/)).toBeDefined();
    expect(screen.queryByText("Chart drawn")).toBeNull();
    await waitFor(() => {
      expect(report).toHaveBeenCalledWith("chart", true);
    });
    view.rerender(
      <PageProvider value={page}>
        <ComponentView component={{ ...component, y: ["m0"] }} />
      </PageProvider>,
    );
    expect(screen.getByText("Chart drawn")).toBeDefined();
  },
);

it("falls back in chat without changing the returned rows", () => {
  const query = { columns, rows: result.current.rows, truncated: true };
  render(<QueryView result={query} theme={THEME} timezone="America/New_York" />);
  expect(screen.getByRole("status").textContent).toContain("This chart is too large");
  expect(screen.getByRole("table")).toBeDefined();
  expect(table.mock.calls.at(-1)?.[0].result.current).toMatchObject({
    rows: query.rows,
    truncated: true,
  });
  expect(screen.queryByText("Chart drawn")).toBeNull();
});
