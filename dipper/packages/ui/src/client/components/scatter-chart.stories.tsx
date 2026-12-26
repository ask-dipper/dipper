import {
  type Column,
  type DatasetResult,
  scatterOverlays,
  type ScatterOverlaySpec,
  scatterData,
  type ScatterSpec,
} from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CHANNEL, ORDERS, resultOf, REVENUE } from "../../../stories/sample.ts";
import { ScatterChart } from "./scatter-chart.tsx";

const meta = {
  title: "Components/Scatter plot",
  component: ScatterChart,
  decorators: [
    (Story) => (
      <div className="h-96 max-w-3xl rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ScatterChart>;
export default meta;

type Story = StoryObj<typeof meta>;

const PRODUCT: Column = { name: "products.name", title: "Products Name", type: "string" };
const RATE: Column = {
  name: "orders.return_rate",
  title: "Orders Return Rate",
  shortTitle: "Return Rate",
  type: "number",
  format: "percent",
};
const CHANNELS = ["Online", "Wholesale", "Retail"];

/** Made-up products: each sells more or less than the last, and earns roughly in step. */
const PRODUCTS = Array.from({ length: 36 }, (_, i) => {
  const orders = 40 + ((i * 37) % 29) * 22 + i * 9;
  return {
    [PRODUCT.name]: `Product ${String(i + 1)}`,
    [CHANNEL.name]: CHANNELS[i % CHANNELS.length] ?? null,
    [ORDERS.name]: orders,
    [REVENUE.name]: orders * (38 + ((i * 13) % 17)) - 9_000,
    [RATE.name]: 0.012 + ((i * 7) % 19) / 500,
  };
});

const ALL = resultOf([PRODUCT, CHANNEL, ORDERS, REVENUE, RATE], PRODUCTS);

/** The plot of a result, as an app page draws it. */
function plotOf(
  spec: Partial<ScatterSpec> & ScatterOverlaySpec = {},
  result: DatasetResult = ALL,
): Story {
  const data = scatterData({ x: ORDERS.name, y: REVENUE.name, ...spec }, result, {});
  if (data === null) {
    throw new Error("The sample data is too large for a scatter plot.");
  }
  return { args: { data, overlays: scatterOverlays(spec, data, result.current.truncated) } };
}

/** Revenue against orders, a point per product. Some products lose money, below zero. */
export const Default: Story = plotOf();

export const ByGroup: Story = plotOf({ group: CHANNEL.name });

/** Hovering a point also writes the fields its tooltip adds, under x and y. */
export const TooltipFields: Story = plotOf({
  group: CHANNEL.name,
  tooltip: [RATE.name, CHANNEL.name],
});

/** Points colored by channel and named by product, with the channel in a row of its own. */
export const TooltipTitle: Story = plotOf({
  group: CHANNEL.name,
  tooltip_title: [PRODUCT.name],
  tooltip: [CHANNEL.name, RATE.name],
});

/** Rates between 1% and 5% on x keep their own places and labels. */
export const SmallFractions: Story = plotOf({ x: RATE.name, group: CHANNEL.name });

export const SinglePoint: Story = plotOf(
  {},
  { ...ALL, current: { ...ALL.current, rows: PRODUCTS.slice(0, 1) } },
);

export const NoPoints: Story = plotOf({}, { ...ALL, current: { ...ALL.current, rows: [] } });

/** A target on y and the median of x: each axis sets its own lines. */
export const ReferenceLines: Story = plotOf({
  group: CHANNEL.name,
  lines: {
    x: [{ how: "median" }],
    y: [{ value: 20_000, label: "Target", color: "good" }, { how: "average" }],
  },
});

/** One line on each axis makes four sections, each named with its count, one of them tinted. */
export const Sections: Story = plotOf({
  lines: { x: [{ how: "median" }], y: [{ how: "median" }] },
  sections: [
    { y: 2, label: "Small, high value" },
    { x: 2, y: 2, label: "Stars" },
    { label: "Quiet" },
    { x: 2, label: "Busy, low value", color: "warning" },
  ],
});

/** Two lines on each axis make nine sections, of which the plot names five. */
export const SectionsBetweenSeveralLines: Story = plotOf({
  group: CHANNEL.name,
  lines: { x: [{ value: 300 }, { value: 700 }], y: [{ value: 10_000 }, { value: 30_000 }] },
  sections: [
    { label: "Quiet" },
    { x: 2, y: 2, label: "Typical" },
    { x: 3, y: 3, label: "Stars", color: "good" },
    { x: 1, y: 3, label: "Hidden gems" },
    { x: 3, y: 1, label: "Low value", color: "bad" },
  ],
});

/** Lines on one axis alone make bands. In a narrow card a long name loses its count, then its end. */
export const NarrowBands: Story = {
  ...plotOf({
    lines: { x: [{ how: "median" }] },
    sections: [
      { label: "Slower than most products" },
      { x: 2, label: "Faster than most", color: "accent" },
    ],
  }),
  decorators: [
    (Story) => (
      <div className="h-80 w-80">
        <Story />
      </div>
    ),
  ],
};

/** A line past every point stretches its axis to stay in view. */
export const ReferenceLinePastThePoints: Story = plotOf({
  lines: { x: [{ value: 1_500, label: "Goal", color: "accent" }] },
});

export const LinearTrend: Story = plotOf({ trendline: { how: "linear" } });

export const LogarithmicTrend: Story = plotOf({
  group: CHANNEL.name,
  trendline: { how: "logarithmic" },
});

/** Return rates are all above zero, as an exponential curve needs. */
export const ExponentialTrend: Story = plotOf({ y: RATE.name, trendline: { how: "exponential" } });

export const MovingAverage: Story = plotOf({ trendline: { how: "moving_average", window: 6 } });

/** Some products lose money, so revenue has no exponential curve, and the plot says so. */
export const NoTrendline: Story = plotOf({ trendline: { how: "exponential" } });

export const TrendAndReferenceLines: Story = plotOf({
  group: CHANNEL.name,
  trendline: { how: "linear" },
  lines: { x: [{ how: "average" }], y: [{ how: "average" }] },
});

/** A few products sell hundreds of times what the rest do, and crowd them into the left edge. */
const SKEWED = resultOf(
  [PRODUCT, CHANNEL, ORDERS, REVENUE, RATE],
  PRODUCTS.map((product, i) => {
    const orders = Math.round(8 * 1.32 ** i * (1 + ((i * 7) % 5) / 6));
    return { ...product, [ORDERS.name]: orders, [REVENUE.name]: orders * (30 + ((i * 13) % 17)) };
  }),
);

export const CrowdedByAFewLargeValues: Story = plotOf({ group: CHANNEL.name }, SKEWED);

/** The same points with x spaced by powers of ten. */
export const LogScale: Story = plotOf({ group: CHANNEL.name, x_scale: "log" }, SKEWED);

/** Revenue runs over as many powers of ten as orders, so both axes are spaced by them. */
export const LogScaleOnBothAxes: Story = plotOf(
  {
    group: CHANNEL.name,
    x_scale: "log",
    y_scale: "log",
    trendline: { how: "linear" },
    lines: { y: [{ how: "median" }] },
  },
  SKEWED,
);

/** On a logarithmic x a straight trendline bends, and a reference line keeps its place. */
export const LogScaleWithOverlays: Story = plotOf(
  {
    group: CHANNEL.name,
    x_scale: "log",
    trendline: { how: "linear" },
    lines: { x: [{ how: "median" }] },
  },
  SKEWED,
);

/** Some products sold nothing, so the plot stays linear and says why. */
export const LogScaleRefused: Story = plotOf(
  { x_scale: "log" },
  {
    ...SKEWED,
    current: {
      ...SKEWED.current,
      rows: SKEWED.current.rows.map((row, i) => (i < 3 ? { ...row, [ORDERS.name]: 0 } : row)),
    },
  },
);
