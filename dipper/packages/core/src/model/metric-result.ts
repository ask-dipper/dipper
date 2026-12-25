// What metric.list returns, as schemas with no Node modules, so browser code can parse it too
// (concept/metrics.md#metrics-page).
import Type, { type Static } from "typebox";
import { AppId, Change, DatasetResult, Period } from "@dipper/contracts";
import { BETTER } from "../cube/schema.ts";

/** The icon of a metric whose definition names none: a chart line. */
export const DEFAULT_METRIC_ICON = "chart-line";

export const Calculation = Type.Object({
  aggregation: Type.String({
    description:
      "How Cube works it out over rows, as the model says it, such as sum, count, count_distinct, or number for a metric calculated from other metrics.",
  }),
  sql: Type.Optional(Type.String({ description: "What it adds up or works out, in SQL." })),
  filters: Type.Optional(
    Type.Array(Type.String(), { description: "The SQL conditions a row must meet to count." }),
  ),
  rollingWindow: Type.Optional(
    Type.String({ description: "The window it adds up over each date, such as trailing 7 day." }),
  ),
});
export type Calculation = Static<typeof Calculation>;

const SplitBy = Type.Object({
  name: Type.String({
    description: "The dimension's name in a query, such as sales.sales_channel.",
  }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(Type.String({ description: "What it means, from the Cube model." })),
  nuance: Type.Optional(
    Type.String({ description: "One line this cube adds under the dimension's definition." }),
  ),
});

const Target = Type.Object({
  name: Type.String({
    description: "The target's name in a query, such as budget.revenue_target.",
  }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(Type.String({ description: "What it means, from the Cube model." })),
});

export const Metric = Type.Object({
  section: Type.Optional(
    Type.String({ description: "The workspace section of this metric’s cube." }),
  ),
  name: Type.String({ description: "The name to use in a query, such as sales.net_revenue." }),
  icon: Type.String({
    description: `A Lucide icon's name, such as circle-dollar-sign. ${DEFAULT_METRIC_ICON} when the definition names none.`,
  }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(Type.String({ description: "What it means, from the Cube model." })),
  aliases: Type.Array(Type.String(), {
    description: "Other words people use for it, such as sales for net revenue.",
  }),
  better: Type.Optional(
    Type.Enum(BETTER, { description: "Whether a higher or a lower number is good." }),
  ),
  nuance: Type.Optional(Type.String({ description: "One line shown under the description." })),
  targetFor: Type.Optional(
    Type.String({ description: "The metric this one is a target for, such as a budget's." }),
  ),
  unlisted: Type.Optional(
    Type.Literal(true, {
      description:
        "Hidden by default from the Metrics page, search, Home picker, and discover. Apps and queries can still read it.",
    }),
  ),
  copyOf: Type.Optional(
    Type.String({
      description:
        "The metric this one holds the same number as, such as sales.net_revenue: a copy kept in a summary cube to be read beside that cube's other metrics. It means what that metric means, without its dimensions and filters.",
    }),
  ),
  sharesTitleWith: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "The other listed metrics with this one's title, by name. A title should name one metric, so one of them needs another title, or to be unlisted when it is a copy.",
    }),
  ),
  date: Type.Optional(
    Type.String({
      description:
        "The time dimension its cube counts it by, such as sales.happened_at. Without one, it can't be on Home.",
    }),
  ),
  targets: Type.Array(Target, {
    description: "Its targets the person's groups can query, such as a budget.",
  }),
  apps: Type.Array(Type.Object({ id: AppId, title: Type.String() }), {
    description: "The apps the person can see that read it.",
  }),
  splitBy: Type.Array(SplitBy, {
    description: "The dimensions its cube offers the person's groups, to split or filter it by.",
  }),
  calculation: Type.Optional(Calculation),
  sources: Type.Optional(
    Type.Array(Type.String(), {
      description: "The data sources its cube reads, when declared in the model.",
    }),
  ),
});
export type Metric = Static<typeof Metric>;

export const MetricList = Type.Object({
  metrics: Type.Array(Metric),
  can: Type.Object({
    editWording: Type.Boolean({
      description:
        "Whether the person may edit a metric's title, description, aliases, icon, and whether it is unlisted, with metric.set_wording.",
    }),
    openCalculation: Type.Boolean({
      description: "Whether the person may change how a metric is calculated.",
    }),
    addMetric: Type.Boolean({
      description:
        "Whether the person may add a metric or a cube, with metric.draft and cube.draft.",
    }),
  }),
});
export type MetricList = Static<typeof MetricList>;

/** What metric.set_wording returns: the wording as it was saved. */
export const MetricWording = Type.Object({
  name: Type.String({ description: "The metric's name in queries, such as orders.count." }),
  file: Type.String({ description: "The cube file in the client repo that holds it." }),
  title: Type.String({ description: "The name people see, as saved." }),
  icon: Type.Optional(
    Type.String({
      description: "The Lucide icon's name that was saved. Absent when none was given.",
    }),
  ),
  description: Type.String({ description: "What it means, as saved." }),
  aliases: Type.Array(Type.String(), { description: "Other words people use for it, as saved." }),
  unlisted: Type.Optional(
    Type.Boolean({
      description:
        "Whether the metric is hidden by default from browsing and discovery. Absent when unchanged.",
    }),
  ),
  warnings: Type.Array(Type.String(), {
    description: "What to settle that didn't stop the change, such as an alias another metric has.",
  }),
});
export type MetricWording = Static<typeof MetricWording>;

/** How many metrics Home shows at most. */
export const HOME_METRICS = 8;

/**
 * Whether a metric can be on Home: its cube names the date it is counted by, it isn't another
 * metric's target, and it isn't unlisted. home.set, home.metric.run, and the picker on Home all
 * ask this.
 */
export function canBeOnHome<M extends Pick<Metric, "date" | "targetFor" | "unlisted">>(
  metric: M,
): metric is M & { readonly date: string } {
  return metric.date !== undefined && metric.targetFor === undefined && metric.unlisted !== true;
}

/** A metric on Home, as its number tile names it. */
export const HomeMetric = Type.Object({
  name: Metric.properties.name,
  icon: Metric.properties.icon,
  title: Metric.properties.title,
  description: Metric.properties.description,
  better: Metric.properties.better,
});
export type HomeMetric = Static<typeof HomeMetric>;

/** A Home metric with the date it is counted by. */
export type DatedMetric = HomeMetric & { readonly date: string };

/** How many weeks or months before the current one Home's tiles can cover at most. */
export const HOME_RANGE_MAX = 12;

/** The weeks or months a person chose for their Home's tiles, in place of the last 7 completed days. */
export const HomeRange = Type.Object(
  {
    unit: Type.Enum(["week", "month"], {
      description: "Whole weeks, which start on the client's week start, or whole months.",
    }),
    count: Type.Integer({
      minimum: 1,
      maximum: HOME_RANGE_MAX,
      description: "How many completed weeks or months before the current one.",
    }),
    current: Type.Boolean({
      description:
        "Whether to add the current week or month so far, through yesterday. It is in progress, so it is compared with the same part of the earlier week or month.",
    }),
  },
  { additionalProperties: false },
);
export type HomeRange = Static<typeof HomeRange>;

/** What home.metric.list returns: the metrics on the person's Home, and the days their tiles cover. */
export const HomeMetrics = Type.Object({
  metrics: Type.Array(HomeMetric, {
    maxItems: HOME_METRICS,
    description: "In the order Home shows them.",
  }),
  period: Type.Object(
    { current: Period, previous: Period },
    {
      description:
        "The days the tiles cover, and the days they are compared with: the last 7 completed days and the 7 before them, or the person's weeks or months and the same length of time before them.",
    },
  ),
  range: Type.Optional(HomeRange),
  inProgress: Type.Optional(
    Type.Object(
      { unit: HomeRange.properties.unit, days: Period, compared: Period },
      {
        description:
          "The current week or month, when the tiles include it and it has a completed day: the days of it they cover so far, and the days of the earlier week or month those are compared with. Its numbers aren't final.",
      },
    ),
  ),
  chosen: Type.Boolean({
    description:
      "Whether the person chose these numbers or they differ from the current starting layout.",
  }),
  canChoose: Type.Boolean({
    description:
      "Whether a choice of metrics or of weeks or months can be kept. It can't where Dipper has no database set.",
  }),
  canRefresh: Type.Boolean({
    description:
      "Whether the person can refresh the tiles' numbers with home.mirror.refresh: an admin or a developer, where a Home mirror is kept.",
  }),
});
export type HomeMetrics = Static<typeof HomeMetrics>;

const TrendValues = Type.Array(Type.Union([Type.Number(), Type.Null()]));

/**
 * A tile as the Home mirror keeps it: the metric's number over each period, as a dataset result, and its
 * value on each day of both, for the tile's small line.
 */
export const HomeMetricResult = Type.Object({
  ...DatasetResult.properties,
  trend: Type.Object(
    { current: TrendValues, previous: TrendValues },
    {
      description:
        "The metric on each day the tile covers, and on each day it is compared with, in day order. Null on a day it has no value.",
    },
  ),
});
export type HomeMetricResult = Static<typeof HomeMetricResult>;

/** What home.metric.run returns: the tile, and its change worked out from the two numbers. */
export const HomeMetricReading = Type.Object({
  ...HomeMetricResult.properties,
  change: Type.Optional({
    ...Change,
    description:
      "The number's change as the tile's pill shows it. Unset when there is none, as from 0 or without data.",
  }),
});
export type HomeMetricReading = Static<typeof HomeMetricReading>;
