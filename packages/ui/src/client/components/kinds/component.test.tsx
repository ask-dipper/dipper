// @vitest-environment happy-dom
import type { App, Component, DatasetResult } from "@dipper/core/browser";
import { cleanup, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChartData } from "../../data/series.ts";
import { renderComponent } from "../../../../test/client/components/page.tsx";

vi.mock("../series-chart.tsx", () => ({
  SeriesChart: ({ data, horizontal }: { data: ChartData; horizontal?: boolean }) => (
    <pre data-horizontal={horizontal === true}>{JSON.stringify(data.rows)}</pre>
  ),
}));

it("passes the app dataset's numeric grouping, not its measures or date filter, to the chart", () => {
  const component = { id: "scores", type: "bar" as const, dataset: "scores", y: ["orders.aov"] };
  const app: App = {
    id: "sales",
    title: "Sales",
    datasets: {
      scores: {
        dimensions: ["orders.score"],
        measures: ["orders.aov", "orders.count"],
        timeDimension: { dimension: "orders.created_at" },
      },
    },
    layout: { fill: component },
  };
  const result: DatasetResult = {
    columns: [
      { name: "orders.score", title: "Score", type: "number" },
      { name: "orders.aov", title: "AOV", type: "number" },
      { name: "orders.count", title: "Count", type: "number" },
    ],
    current: {
      dates: null,
      truncated: false,
      rows: [
        { "orders.score": 1, "orders.aov": 10, "orders.count": 2 },
        { "orders.score": 2, "orders.aov": 20, "orders.count": 3 },
      ],
    },
    comparison: null,
    note: null,
  };
  renderComponent(app, component, { scores: result });
  const drawn = screen.getByText(/"label":"1"/);
  expect(drawn.textContent).toContain('"label":"2","s0":20');
  expect(drawn.dataset["horizontal"]).toBe("false");
  cleanup();
  renderComponent(app, { ...component, horizontal: true }, { scores: result });
  expect(screen.getByText(/"label":"1"/).dataset["horizontal"]).toBe("true");
});

describe("a table", () => {
  const result: DatasetResult = {
    columns: [
      { name: "sales.channel", title: "Sales channel", type: "string" },
      { name: "sales.net", title: "Sales Net revenue", shortTitle: "Net revenue", type: "number" },
      { name: "sales.returns", title: "Sales Returns", shortTitle: "Returns", type: "number" },
    ],
    current: { dates: null, truncated: false, rows: [{ "sales.channel": "web", "sales.net": 1 }] },
    comparison: null,
    note: null,
  };
  const show = async (
    component: Extract<Component, { type: "table" }>,
    datasets: App["datasets"] = {},
    value = result,
  ) => {
    const app: App = { id: "sales", title: "Sales", datasets, layout: { fill: component } };
    renderComponent(app, component, { channels: value });
    return (await screen.findByRole("heading", { level: 2 })).textContent;
  };

  it("is titled by the measures it shows, as a chart is", async () => {
    expect(await show({ id: "t", type: "table", dataset: "channels" })).toBe(
      "Net revenue and returns",
    );
    cleanup();
    const columns = ["sales.channel", "sales.returns"];
    expect(await show({ id: "t", type: "table", dataset: "channels", columns })).toBe("Returns");
  });

  it("heads a column with the label the table gives it, in its header and its title", async () => {
    const labels = { "sales.returns": "Money sent back" };
    const columns = ["sales.channel", "sales.returns"];
    expect(await show({ id: "t", type: "table", dataset: "channels", columns, labels })).toBe(
      "Money sent back",
    );
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      expect.any(String),
      "Money sent back",
    ]);
  });

  it("leaves a number the rows are grouped by out of its title", async () => {
    const scores: DatasetResult = {
      ...result,
      columns: [
        { name: "orders.score", title: "Orders Score", shortTitle: "Score", type: "number" },
        ...result.columns.slice(1),
      ],
    };
    const datasets = { channels: { dimensions: ["orders.score"], measures: ["sales.net"] } };
    expect(await show({ id: "t", type: "table", dataset: "channels" }, datasets, scores)).toBe(
      "Net revenue and returns",
    );
  });
});
