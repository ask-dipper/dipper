import type { Column, DatasetResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { comboData, type ComboSpec } from "../data/combo.ts";
import {
  BY_CHANNEL,
  resultOf,
  RETURNS,
  REVENUE,
  REVENUE_WEEKLY,
  SAMPLE_EVENTS,
} from "../../../stories/sample.ts";
import { ComboChart, type ComboChartProps } from "./combo-chart.tsx";

const meta = {
  title: "Components/Combo chart",
  component: ComboChart,
  decorators: [
    (Story) => (
      <div className="h-96 max-w-3xl rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ComboChart>;
export default meta;

type Story = StoryObj<typeof meta>;

const RATE: Column = {
  name: "sales.return_rate",
  title: "Sales Return Rate",
  shortTitle: "Return Rate",
  type: "number",
  format: "percent",
};

/** Made-up shares of revenue returned: between 4% and 11%, higher in the busier weeks. */
const withRates = (result: DatasetResult): DatasetResult =>
  resultOf(
    [...result.columns, RETURNS, RATE],
    result.current.rows.map((row, i) => {
      const rate = 0.04 + ((i * 5) % 8) / 100;
      return {
        ...row,
        [RETURNS.name]: Math.round(Number(row[REVENUE.name]) * rate),
        [RATE.name]: rate,
      };
    }),
  );

const WEEKLY = withRates(REVENUE_WEEKLY);
const CHANNELS = withRates(BY_CHANNEL);

const REVENUE_AND_RATE: ComboSpec = { bars: [REVENUE.name], lines: [RATE.name] };

/** The chart of a result, as an app page draws it. */
function chartOf(result: DatasetResult, spec = REVENUE_AND_RATE): ComboChartProps {
  const data = comboData(spec, result, {});
  if (data === null) {
    throw new Error("The sample data is too large for a chart.");
  }
  return { data };
}

/** Net revenue as bars on the left axis, with the return rate as a line on the right. */
export const RevenueAndReturnRate: Story = { args: chartOf(WEEKLY) };

/** Two measures as bars side by side, on one axis. */
export const TwoBars: Story = {
  args: chartOf(WEEKLY, { bars: [REVENUE.name, RETURNS.name], lines: [RATE.name] }),
};

export const ByCategory: Story = { args: chartOf(CHANNELS) };

/** The names and formats the chart sets, in its legend, tooltip, and axes. */
export const LabelsAndFormats: Story = {
  args: chartOf(WEEKLY, {
    ...REVENUE_AND_RATE,
    labels: { [REVENUE.name]: "Net sales", [RATE.name]: "Returned" },
    format: { decimals: 0 },
    formats: { [RATE.name]: { decimals: 1, compact: false } },
  }),
};

/** The brand's events above their weeks. */
export const WithEvents: Story = {
  args: { ...chartOf(WEEKLY), events: SAMPLE_EVENTS, dates: WEEKLY.current.dates },
};

/** One bucket has no line through it, so its line value draws as a dot. */
export const SingleBucket: Story = {
  args: chartOf({
    ...WEEKLY,
    current: { ...WEEKLY.current, rows: WEEKLY.current.rows.slice(0, 1) },
  }),
};

export const NoRows: Story = {
  args: chartOf({ ...WEEKLY, current: { ...WEEKLY.current, rows: [] } }),
};

const CUMULATIVE: Column = {
  name: "sales.cumulative_share",
  title: "Cumulative Share",
  shortTitle: "Cumulative %",
  type: "number",
  format: "percent",
};

const PARETO_CHANNELS: DatasetResult = (() => {
  const rows = [
    { "orders.channel": "Direct", [REVENUE.name]: 420_000, [CUMULATIVE.name]: 0.42 },
    { "orders.channel": "Paid Search", [REVENUE.name]: 260_000, [CUMULATIVE.name]: 0.68 },
    { "orders.channel": "Social", [REVENUE.name]: 170_000, [CUMULATIVE.name]: 0.85 },
    { "orders.channel": "Email", [REVENUE.name]: 100_000, [CUMULATIVE.name]: 0.95 },
    { "orders.channel": "Referral", [REVENUE.name]: 50_000, [CUMULATIVE.name]: 1 },
  ];
  return resultOf(
    [{ name: "orders.channel", title: "Channel", type: "string" }, REVENUE, CUMULATIVE],
    rows,
  );
})();

const PARETO_SPEC: ComboSpec = { bars: [REVENUE.name], lines: [CUMULATIVE.name] };

/** Pareto chart: auto-scaled cumulative share lands at 125% instead of jumping to 200%. */
export const ParetoAutoScale: Story = {
  args: chartOf(PARETO_CHANNELS, PARETO_SPEC),
};

/** Pareto chart with pinned right axis (0%–100%) and left axis ($0–$500K). */
export const PinnedAxes: Story = {
  args: {
    ...chartOf(PARETO_CHANNELS, PARETO_SPEC),
    yAxis: { min: 0, max: 500_000 },
    rightAxis: { min: 0, max: 1 },
  },
};
