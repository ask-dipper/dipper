// Layers over a series chart, from other data (concept/apps.md#chart-layers).
import {
  chartData,
  loadedLayers,
  withLayers,
  type Column,
  type SeriesComponent,
  type SeriesType,
} from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { resultOf, REVENUE, REVENUE_WEEKLY, SAMPLE_EVENTS } from "../../../stories/sample.ts";
import { SeriesChart, type SeriesChartProps } from "./series-chart.tsx";

const meta = {
  title: "Components/Series chart layers",
  component: SeriesChart,
  decorators: [
    (Story) => (
      <div className="h-96 max-w-3xl rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SeriesChart>;
export default meta;

type Story = StoryObj<typeof meta>;

const column = (name: string, type: Column["type"]): Column => ({
  ...{ name, title: name, shortTitle: name, type },
});

/** From the last week with sales to five weeks past it, wider as it goes. */
const FORECAST = resultOf(
  [column("week", "time"), ...["revenue", "low", "high"].map((name) => column(name, "number"))],
  ["04-20", "04-27", "05-04", "05-11", "05-18", "05-25"].map((day, ahead) => {
    const revenue = 44_200 + ahead * 700;
    return {
      ...{ week: `2026-${day}T00:00:00.000`, revenue },
      ...{ low: revenue - ahead * 1_500, high: revenue + ahead * 1_700 },
    };
  }),
);

const STOCKOUTS = resultOf(
  [column("day", "time"), column("product", "string")],
  [
    { day: "2026-03-18T00:00:00.000", product: "Blue mug sold out" },
    { day: "2026-04-08T00:00:00.000", product: "Red mug sold out" },
  ],
);

function layered(type: SeriesType, more: Partial<SeriesChartProps> = {}): SeriesChartProps {
  const chart: SeriesComponent = {
    ...{ id: "revenue", type, dataset: "weekly", y: [REVENUE.name] },
    layers: [
      {
        ...{ dataset: "forecast", label: "Forecast", line: "revenue" },
        band: { low: "low", high: "high" },
      },
      { dataset: "stockouts", label: "Stockouts", markers: "product" },
    ],
  };
  const datasets = {
    forecast: {
      source: "function" as const,
      function: "workspace.forecast",
      tables: { data: "weekly" },
    },
  };
  const reads = new Map([
    ["forecast", FORECAST],
    ["stockouts", STOCKOUTS],
  ]);
  const data = withLayers(
    chartData(chart, { ...REVENUE_WEEKLY, comparison: null }, {}),
    loadedLayers(chart, datasets, (name) => reads.get(name)),
  );
  if (data === null) {
    throw new Error("The sample data is too large for a chart.");
  }
  return { kind: type, data, ...more };
}

/** A Python function's forecast with its likely range, and the days a query found stockouts on. */
export const Line: Story = { args: layered("line") };

export const Bar: Story = { args: layered("bar") };

export const StackedArea: Story = { args: layered("stacked_area") };

/** A layer's dates sit beside the brand's own events, and a fixed axis leaves room for the band. */
export const WithEvents: Story = {
  args: layered("line", { events: SAMPLE_EVENTS, yAxis: { min: 20_000 } }),
};
