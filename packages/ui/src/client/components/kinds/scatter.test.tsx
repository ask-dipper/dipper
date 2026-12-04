// @vitest-environment happy-dom
import type { App, DatasetResult } from "@dipper/core/browser";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MAX_POINTS } from "../../data/scatter.ts";
import { renderComponent } from "../../../../test/client/components/page.tsx";

vi.mock("../data-table.tsx", () => ({ DataTable: () => <table /> }));
vi.mock("../scatter-chart.tsx", () => ({ ScatterChart: () => <div>Plot drawn</div> }));

const columns: DatasetResult["columns"] = [
  { name: "sku", title: "SKU", type: "string" },
  { name: "orders", title: "Orders", type: "number" },
  { name: "revenue", title: "Net revenue", type: "number" },
];

function renderScatter(x: string, points: number): void {
  const component = { id: "plot", type: "scatter" as const, dataset: "skus", x, y: "revenue" };
  const app: App = {
    id: "sales",
    title: "Sales",
    datasets: { skus: { dimensions: ["sku"], measures: ["orders", "revenue"] } },
    layout: { fill: component },
  };
  const rows = Array.from({ length: points }, (_, i) => ({
    sku: `S${String(i)}`,
    orders: i,
    revenue: i,
  }));
  const value = {
    columns,
    current: { dates: null, rows, truncated: false },
    comparison: null,
    note: null,
  };
  renderComponent(app, component, { skus: value });
}

it("draws its points under a title that names both axes", () => {
  renderScatter("orders", 3);
  expect(screen.getByText("Plot drawn")).toBeDefined();
  expect(screen.getByText("Net revenue by Orders")).toBeDefined();
});

it("shows a table in place of more points than a plot holds", async () => {
  renderScatter("orders", MAX_POINTS + 1);
  expect(await screen.findByRole("table")).toBeDefined();
  expect(screen.getByRole("status").textContent).toContain("This chart is too large");
});

it("says which axis isn't a number", () => {
  renderScatter("sku", 3);
  expect(screen.getByRole("alert").textContent).toContain("plot's x, sku, isn't a number.");
  expect(screen.queryByText("Plot drawn")).toBeNull();
});
