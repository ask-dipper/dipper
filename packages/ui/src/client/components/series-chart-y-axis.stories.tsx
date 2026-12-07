import type { AxisEnds, Column, DatasetResult, SeriesType, YAxis } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { chartData } from "../data/series.ts";
import { resultOf, REVENUE, REVENUE_WEEKLY } from "../../../stories/sample.ts";
import { SeriesChart } from "./series-chart.tsx";
import { SharedScalesProvider } from "./shared-scales.tsx";

const WEEKS: DatasetResult = { ...REVENUE_WEEKLY, comparison: null };

/** The same weeks at a tenth of the revenue, as a smaller channel's might be. */
const TENTH: DatasetResult = {
  ...WEEKS,
  current: {
    ...WEEKS.current,
    rows: WEEKS.current.rows.map((row) => {
      const value = row[REVENUE.name];
      return typeof value === "number" ? { ...row, [REVENUE.name]: value / 10 } : row;
    }),
  },
};

interface Tile {
  readonly id: string;
  readonly kind: SeriesType;
  readonly result: DatasetResult;
  readonly y?: readonly string[];
  readonly right?: readonly string[];
  readonly yAxis?: YAxis;
  readonly rightAxis?: AxisEnds;
}

function Chart({ id, kind, result, y, right, yAxis, rightAxis }: Tile): ReactNode {
  const data = chartData(
    { y: y ?? [REVENUE.name], ...(right === undefined ? {} : { right }) },
    result,
    {},
  );
  if (data === null) {
    throw new Error("The sample data is too large for a chart.");
  }
  return (
    <div className="h-72 rounded-card bg-card p-4 shadow-card">
      <SeriesChart id={id} kind={kind} data={data} yAxis={yAxis} rightAxis={rightAxis} />
    </div>
  );
}

/** Charts side by side on one page, which shares the scales their y_axis names. */
function SideBySide({ tiles }: { readonly tiles: readonly Tile[] }): ReactNode {
  return (
    <SharedScalesProvider>
      <div className="grid max-w-4xl grid-cols-2 gap-4">
        {tiles.map((tile) => (
          <Chart key={tile.id} {...tile} />
        ))}
      </div>
    </SharedScalesProvider>
  );
}

const meta = {
  title: "Components/Series chart/Y axis",
  component: SideBySide,
} satisfies Meta<typeof SideBySide>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Without a y_axis, each chart fits its own values, so a tenth of the revenue looks as large. */
export const Fitted: Story = {
  args: {
    tiles: [
      { id: "all", kind: "bar", result: WEEKS },
      { id: "tenth", kind: "bar", result: TENTH },
    ],
  },
};

/** Sharing a scale, the chart with a tenth of the revenue draws a tenth as tall. */
export const SharedScale: Story = {
  args: {
    tiles: [
      { id: "all", kind: "bar", result: WEEKS, yAxis: { scale: "revenue" } },
      { id: "tenth", kind: "bar", result: TENTH, yAxis: { scale: "revenue" } },
      { id: "all_line", kind: "line", result: WEEKS, yAxis: { scale: "revenue" } },
      { id: "tenth_line", kind: "area", result: TENTH, yAxis: { scale: "revenue" } },
    ],
  },
};

/** Fixed ends: from 30,000 to 50,000, so the weeks' differences show. */
export const FixedEnds: Story = {
  args: {
    tiles: [{ id: "all", kind: "line", result: WEEKS, yAxis: { min: 30_000, max: 50_000 } }],
  },
};

const RATE: Column = {
  name: "sales.return_rate",
  title: "Return Rate",
  shortTitle: "Return Rate",
  type: "number",
  format: "percent",
};

const WITH_RATE: DatasetResult = resultOf(
  [...WEEKS.columns, RATE],
  WEEKS.current.rows.map((row, index) => ({
    ...row,
    [RATE.name]: 0.05 + ((index * 3) % 7) / 100,
  })),
);

/** Dual-axis line chart with both left ($0–$60K) and right (0%–20%) axes pinned. */
export const DualAxisPinned: Story = {
  args: {
    tiles: [
      {
        id: "dual",
        kind: "line",
        result: WITH_RATE,
        y: [REVENUE.name, RATE.name],
        right: [RATE.name],
        yAxis: { min: 0, max: 60_000 },
        rightAxis: { min: 0, max: 0.2 },
      },
    ],
  },
};
