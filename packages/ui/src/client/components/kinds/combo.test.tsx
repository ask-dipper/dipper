// @vitest-environment happy-dom
import type { App, DatasetResult } from "@dipper/core/browser";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderComponent } from "../../../../test/client/components/page.tsx";

vi.mock("../data-table.tsx", () => ({ DataTable: () => <table /> }));
vi.mock("../combo-chart.tsx", () => ({ ComboChart: () => <div>Chart drawn</div> }));

const columns: DatasetResult["columns"] = [
  { name: "channel", title: "Channel", type: "string" },
  { name: "region", title: "Region", type: "string" },
  { name: "revenue", title: "Net revenue", type: "number" },
  { name: "return_rate", title: "Return rate", type: "number" },
];

function renderCombo(dimensions: string[], title?: string): void {
  const component = {
    id: "rev_rate",
    type: "combo" as const,
    dataset: "channels",
    bars: ["revenue"],
    lines: ["return_rate"],
    ...(title === undefined ? {} : { title }),
  };
  const app: App = {
    id: "sales",
    title: "Sales",
    datasets: { channels: { dimensions, measures: ["revenue", "return_rate"] } },
    layout: { fill: component },
  };
  const rows = [{ channel: "Online", region: "East", revenue: 100, return_rate: 0.1 }];
  const value = {
    columns,
    current: { dates: null, rows, truncated: false },
    comparison: null,
    note: null,
  };
  renderComponent(app, component, { channels: value });
}

it("draws its chart under a title that names its bars and its lines", () => {
  renderCombo(["channel"]);
  expect(screen.getByText("Chart drawn")).toBeDefined();
  expect(screen.getByText("Net revenue and return rate")).toBeDefined();
});

it("takes the title the component sets", () => {
  renderCombo(["channel"], "Revenue against returns");
  expect(screen.getByText("Revenue against returns")).toBeDefined();
});

it("shows a table when a second dimension would split its measures", async () => {
  renderCombo(["channel", "region"]);
  expect(await screen.findByRole("table")).toBeDefined();
  expect(screen.queryByText("Chart drawn")).toBeNull();
});
