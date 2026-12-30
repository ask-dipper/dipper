import { type DatasetResult, type Event, type SeriesType, chartData } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { datesLabel } from "../data/periods.ts";
import {
  BY_CHANNEL,
  CHANNEL,
  ORDERS,
  resultOf,
  RETURNS,
  REVENUE,
  REVENUE_WEEKLY,
  SAMPLE_EVENTS,
} from "../../../stories/sample.ts";
import { SeriesChart, type SeriesChartProps } from "./series-chart.tsx";

const meta = {
  title: "Components/Series chart",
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

/** The chart of a result's revenue, or of the measures named, as an app page draws it. */
function chartOf(
  kind: SeriesType,
  result: DatasetResult,
  y = [REVENUE.name],
  more: Omit<Parameters<typeof chartData>[0], "y"> = {},
): SeriesChartProps {
  const data = chartData({ y, ...more }, result, {});
  if (data === null) {
    throw new Error("The sample data is too large for a chart.");
  }
  const { comparison } = result;
  return {
    kind,
    data,
    comparisonLabel: comparison === null ? undefined : datesLabel(comparison.dates),
  };
}

const ALONE: DatasetResult = { ...REVENUE_WEEKLY, comparison: null };

export const Line: Story = { args: chartOf("line", ALONE) };

/** The same weeks, with a value only in those named by their place. */
const only = (...weeks: readonly number[]): DatasetResult => ({
  ...ALONE,
  current: {
    ...ALONE.current,
    rows: ALONE.current.rows.map((row, week) =>
      weeks.includes(week) ? row : { ...row, [REVENUE.name]: null },
    ),
  },
});

/** One week alone, which has no line to join it to, so a dot marks it. */
const ONE_WEEK: DatasetResult = {
  ...ALONE,
  current: { ...ALONE.current, rows: ALONE.current.rows.slice(0, 1) },
};

export const LineWithOnePoint: Story = { args: chartOf("line", ONE_WEEK) };

/** A week with a gap on each side is a dot, beside weeks that a line joins. */
export const LineWithGaps: Story = { args: chartOf("line", only(0, 1, 2, 4)) };

export const AreaWithOnePoint: Story = { args: chartOf("area", ONE_WEEK) };

export const LineWithComparison: Story = { args: chartOf("line", REVENUE_WEEKLY) };

export const Bar: Story = { args: chartOf("bar", ALONE) };

const WITH_ORDERS = (result: DatasetResult): DatasetResult => ({
  ...result,
  columns: [...result.columns, ORDERS],
  current: {
    ...result.current,
    rows: result.current.rows.map((row, week) => ({
      ...row,
      [ORDERS.name]: 310 + 45 * ((week * 3) % 5),
    })),
  },
});

/** Revenue in dollars on the left axis, and orders, a count far smaller, on the right. */
export const LineWithRightAxis: Story = {
  args: chartOf("line", WITH_ORDERS(ALONE), [REVENUE.name, ORDERS.name], { right: [ORDERS.name] }),
};

/** The brand's events above their weeks: a launch, a sale and an outage on one week, and press. */
export const LineWithEvents: Story = {
  args: { ...chartOf("line", ALONE), events: SAMPLE_EVENTS, dates: ALONE.current.dates },
};

export const BarWithEvents: Story = {
  args: { ...chartOf("bar", ALONE), events: SAMPLE_EVENTS, dates: ALONE.current.dates },
};

const DAY = "sales.happened_at.day";
const DAYS = Array.from(
  { length: 91 },
  (_, i) => `${new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10)}T00:00:00.000`,
);

/** Ninety days of revenue: a crowded chart, where one day is a few pixels wide. */
const DAILY: DatasetResult = {
  ...ALONE,
  columns: [{ name: DAY, title: "Day", type: "time" }, REVENUE],
  current: {
    ...ALONE.current,
    dates: { match: "in", periods: [{ first: "2026-02-01", last: "2026-05-02" }] },
    rows: DAYS.map((day, i) => ({
      [DAY]: day,
      [REVENUE.name]: 9000 + 2600 * Math.sin(i / 4) + 90 * ((i * 7) % 11),
    })),
  },
};
const MANY_EVENTS: Event[] = [
  ...SAMPLE_EVENTS,
  ...[
    "Price rise on bundles",
    "Free shipping weekend",
    "Loyalty relaunch",
    "Newsletter feature",
  ].map((title, i): Event => ({
    id: `extra-${String(i)}`,
    type: i === 0 ? "price_change" : "promotion",
    title,
    dates: { start: `2026-03-${String(17 + i * 2)}` },
    added: { by: "maya@acme.com", at: "2026-03-01" },
  })),
];

/** Several events a day or two apart, whose markers crowd each other. */
export const DailyLineWithManyEvents: Story = {
  args: { ...chartOf("line", DAILY), events: MANY_EVENTS, dates: DAILY.current.dates },
};

export const BarWithComparison: Story = { args: chartOf("bar", REVENUE_WEEKLY) };

/** One bar per category, when x isn't a date. */
export const BarByCategory: Story = { args: chartOf("bar", BY_CHANNEL) };

const WEEK = REVENUE_WEEKLY.columns[0]?.name ?? "";
const CHANNELS = ["Online store", "Point of sale", "Wholesale", "Marketplace"];

/** Each week's revenue by channel: these weeks', or a little lower in the weeks before. */
function perChannel(previous = false): DatasetResult["current"]["rows"] {
  const weeks = previous ? (REVENUE_WEEKLY.comparison?.rows ?? []) : REVENUE_WEEKLY.current.rows;
  return weeks.flatMap((row, week) =>
    CHANNELS.map((channel, index) => ({
      [WEEK]: row[WEEK] ?? null,
      [CHANNEL.name]: channel,
      [REVENUE.name]:
        (previous ? 8_000 : 9_000) + 2_500 * index + 700 * ((week * 3 + index * 2) % 5),
    })),
  );
}

const PER_CHANNEL_COLUMNS = [...REVENUE_WEEKLY.columns, CHANNEL];
const PER_CHANNEL = resultOf(PER_CHANNEL_COLUMNS, perChannel());

/** A series per channel, each in its own series color. */
export const LinePerChannel: Story = { args: chartOf("line", PER_CHANNEL) };

/**
 * Series styles the chart sets by hand: Wholesale dashed, Marketplace dotted, and the online
 * store in the palette's fifth color, with the others in the colors left.
 */
export const LineWithSeriesStyles: Story = {
  args: chartOf("line", PER_CHANNEL, [REVENUE.name], {
    colors: { "Online store": 5 },
    strokes: { Wholesale: "dashed", Marketplace: "dotted" },
  }),
};

/** Each week's revenue as a stack of its channels. The tooltip adds the week's total. */
export const StackedBar: Story = { args: chartOf("stacked_bar", PER_CHANNEL) };

/** The stack shows these weeks only. The weeks before show as a total in the tooltip. */
export const StackedBarWithComparison: Story = {
  args: chartOf("stacked_bar", resultOf(PER_CHANNEL_COLUMNS, perChannel(), perChannel(true))),
};

/** Two measures with no split stack as two segments of each category. */
export const StackedBarByCategory: Story = {
  args: chartOf("stacked_bar", BY_CHANNEL, [REVENUE.name, RETURNS.name]),
};

const WITH_RETURNS = resultOf(
  [...REVENUE_WEEKLY.columns, RETURNS],
  REVENUE_WEEKLY.current.rows.map((row, week) => ({
    ...row,
    [RETURNS.name]: -(4_000 + 1_500 * ((week * 3) % 4)),
  })),
);

/** Returns as a negative amount stack down from zero, under the revenue that stacks up. */
export const StackedBarWithNegatives: Story = {
  args: chartOf("stacked_bar", WITH_RETURNS, [REVENUE.name, RETURNS.name]),
};

const PRODUCT = { name: "products.title", title: "Products Title", type: "string" as const };
const PRODUCTS = [
  "Organic cotton crewneck sweatshirt in heather grey, relaxed fit",
  "Canvas weekender tote",
  "Merino beanie",
  "Recycled nylon rain shell with packable hood",
  "Everyday socks, 3 pack",
  "Gift card",
  "Enamel camp mug",
  "Returned holiday bundle",
];
const PRODUCT_REVENUE = [48_200, 39_750, 31_400, 27_900, 18_300, 12_650, 6_100, -2_400];

/** One row per product, in the order given: a ranking is the dataset's own order. */
function byProduct(revenue: readonly number[], names = PRODUCTS): DatasetResult["current"]["rows"] {
  return names.map((title, index) => ({
    [PRODUCT.name]: title,
    [REVENUE.name]: revenue[index] ?? 0,
    [RETURNS.name]: -Math.round(Math.abs(revenue[index] ?? 0) * 0.08),
  }));
}

const BY_PRODUCT_COLUMNS = [PRODUCT, REVENUE, RETURNS];

/** A ranking with long names: categories down the left, largest first as the dataset sorts them. */
export const HorizontalBar: Story = {
  args: {
    ...chartOf("bar", resultOf(BY_PRODUCT_COLUMNS, byProduct(PRODUCT_REVENUE))),
    horizontal: true,
  },
};

/** Each product's bar above the same product's in the comparison period. */
export const HorizontalBarWithComparison: Story = {
  args: {
    ...chartOf(
      "bar",
      resultOf(
        BY_PRODUCT_COLUMNS,
        byProduct(PRODUCT_REVENUE),
        byProduct(PRODUCT_REVENUE.map((value, index) => Math.round(value * (0.8 + 0.05 * index)))),
      ),
    ),
    horizontal: true,
  },
};

/** Revenue runs right of zero and returns left, as two segments of each product's bar. */
export const HorizontalStackedBar: Story = {
  args: {
    ...chartOf(
      "stacked_bar",
      resultOf(BY_PRODUCT_COLUMNS, byProduct(PRODUCT_REVENUE.slice(0, 7), PRODUCTS.slice(0, 7))),
      [REVENUE.name, RETURNS.name],
    ),
    horizontal: true,
  },
};

const MANY = Array.from({ length: 60 }, (_, index) => `Product ${String(index + 1)}`);

/** More categories than fit one above the other: the bars thin, and every few are named. */
export const HorizontalBarManyCategories: Story = {
  args: {
    ...chartOf(
      "bar",
      resultOf(
        BY_PRODUCT_COLUMNS,
        byProduct(
          MANY.map((_, index) => Math.round(50_000 / (1 + index * 0.4))),
          MANY,
        ),
      ),
    ),
    horizontal: true,
  },
};

/** A level someone set, in a theme color, and the chart's own median in the series' color. */
export const LineWithReferenceLines: Story = {
  args: {
    ...chartOf("line", ALONE),
    referenceLines: [{ value: 60_000, label: "Target", color: "good" }, { how: "median" }],
  },
};

/** A reference line draws over the bars, and the axis grows to keep it in view. */
export const BarWithReferenceLine: Story = {
  args: { ...chartOf("bar", ALONE), referenceLines: [{ value: 75_000, label: "Stretch goal" }] },
};

/** A split chart draws one average for each series, in its color, with only its value. */
export const LinePerChannelWithAverages: Story = {
  args: { ...chartOf("line", PER_CHANNEL), referenceLines: [{ how: "average" }] },
};

/** A stack draws one line: the average of its bars' totals. */
export const StackedBarWithAverage: Story = {
  args: { ...chartOf("stacked_bar", PER_CHANNEL), referenceLines: [{ how: "average" }] },
};

const AVERAGE = { ...REVENUE, shortTitle: "Average Order Value", aggType: "number" };
const AVERAGE_PER_CHANNEL = resultOf(
  PER_CHANNEL_COLUMNS.map((column) => (column.name === REVENUE.name ? AVERAGE : column)),
  perChannel().map((row) => ({ ...row, [REVENUE.name]: Number(row[REVENUE.name]) / 100 })),
);

/** An average's parts don't add up, so its channels draw side by side, with a note saying so. */
export const StackedBarNotAdditive: Story = {
  args: chartOf("stacked_bar", AVERAGE_PER_CHANNEL),
};

/** A line with the region down to zero filled in a pale shade of its color. */
export const Area: Story = { args: chartOf("area", ALONE) };

/** The weeks before are a dashed line, with no fill. */
export const AreaWithComparison: Story = { args: chartOf("area", REVENUE_WEEKLY) };

export const AreaWithEvents: Story = {
  args: { ...chartOf("area", ALONE), events: SAMPLE_EVENTS, dates: ALONE.current.dates },
};

/** A series per channel. Their areas overlap, and don't stack. */
export const AreaPerChannel: Story = { args: chartOf("area", PER_CHANNEL) };

/** Each week's revenue as a stack of its channels. The tooltip adds the week's total. */
export const StackedArea: Story = { args: chartOf("stacked_area", PER_CHANNEL) };

/** The stack shows these weeks only. The weeks before show as a total in the tooltip. */
export const StackedAreaWithComparison: Story = {
  args: chartOf("stacked_area", resultOf(PER_CHANNEL_COLUMNS, perChannel(), perChannel(true))),
};

/** Returns as a negative amount stack down from zero, under the revenue that stacks up. */
export const StackedAreaWithNegatives: Story = {
  args: chartOf("stacked_area", WITH_RETURNS, [REVENUE.name, RETURNS.name]),
};

/** An average's parts don't add up, so its channels draw as plain lines, with a note saying so. */
export const StackedAreaNotAdditive: Story = {
  args: chartOf("stacked_area", AVERAGE_PER_CHANNEL),
};

export const NoData: Story = { args: chartOf("line", resultOf(REVENUE_WEEKLY.columns, [])) };

/** Two days of revenue in 30-minute buckets, on the client's clock, busiest in the evening. */
const HALF_HOURS: DatasetResult = resultOf(
  [{ name: "sales.happened_at.minute_30", title: "Sale date", type: "time" }, REVENUE],
  Array.from({ length: 96 }, (_, index) => {
    const day = 14 + Math.floor(index / 48);
    const hour = String(Math.floor((index % 48) / 2)).padStart(2, "0");
    const minute = index % 2 === 0 ? "00" : "30";
    const evening = Math.exp(-(((index % 48) - 40) ** 2) / 60);
    return {
      "sales.happened_at.minute_30": `2026-11-${String(day)}T${hour}:${minute}:00.000`,
      [REVENUE.name]: Math.round(400 + 5200 * evening + 300 * Math.sin(index)),
    };
  }),
);

/** Buckets shorter than a day are labeled with their time (concept/datasets.md#dates). */
export const HalfHours: Story = { args: chartOf("line", HALF_HOURS) };
