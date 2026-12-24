// Home's number tiles for Acme, the made-up client: four metrics over the last 7 completed days
// before the stories' Friday, Nov 6, 2026, with the 7 days before them.
import type { Column, HomeMetricResult, HomeMetrics, HomeRange } from "@dipper/core/browser";
import type { Api, HomeMetricAnswer } from "../src/client/api.ts";
import { ACME_METRICS } from "./sample-metrics.ts";

const PERIOD: HomeMetrics["period"] = {
  current: { first: "2026-10-30", last: "2026-11-05" },
  previous: { first: "2026-10-23", last: "2026-10-29" },
};

/** A tile's metric, with its column's format and its number in each period. */
interface Sample {
  readonly metric: HomeMetrics["metrics"][number];
  readonly format?: string;
  readonly current: number;
  readonly previous: number;
  /** The metric on each of the 7 days, and on each of the 7 before. */
  readonly days: readonly number[];
  readonly daysBefore: readonly number[];
}

const SAMPLES: readonly Sample[] = [
  {
    metric: {
      name: "sales.net_revenue",
      icon: "circle-dollar-sign",
      title: "Net revenue",
      better: "higher",
    },
    format: "currency",
    current: 41_280,
    previous: 38_150,
    days: [5210, 5480, 6120, 6890, 6340, 5560, 5680],
    daysBefore: [5050, 5120, 5490, 6010, 5870, 5290, 5320],
  },
  {
    metric: { name: "orders.count", icon: "receipt", title: "Orders", better: "higher" },
    current: 1184,
    previous: 1226,
    days: [152, 161, 178, 194, 181, 158, 160],
    daysBefore: [160, 166, 181, 199, 188, 165, 167],
  },
  {
    metric: {
      name: "customers.new_customers",
      icon: "user-plus",
      title: "New customers",
      better: "higher",
    },
    current: 312,
    previous: 287,
    days: [38, 41, 47, 55, 49, 40, 42],
    daysBefore: [36, 37, 42, 49, 46, 38, 39],
  },
  {
    metric: { name: "sales.returns", icon: "undo-2", title: "Returns", better: "lower" },
    format: "currency",
    current: 912.4,
    previous: 1046.15,
    days: [142.5, 118, 131.9, 156, 127.4, 110.6, 126],
    daysBefore: [160.2, 151, 139.8, 171.3, 148.6, 137.25, 138],
  },
];

/** What home.metric.list returns for Acme. */
export const SAMPLE_HOME_METRICS: HomeMetrics = {
  metrics: SAMPLES.map(({ metric }) => metric),
  period: PERIOD,
  chosen: false,
  canChoose: true,
  canRefresh: true,
};

function resultOf(sample: Sample): HomeMetricResult {
  const { metric, format, current, previous } = sample;
  const { name, title, better } = metric;
  const column: Column = {
    name,
    title,
    type: "number",
    ...(format === undefined ? {} : { format }),
    ...(better === undefined ? {} : { better }),
  };
  return {
    columns: [column],
    current: {
      dates: { match: "in", periods: [PERIOD.current] },
      rows: [{ [name]: current }],
      truncated: false,
    },
    comparison: {
      compare: "previous_period",
      dates: { match: "in", periods: [PERIOD.previous] },
      rows: [{ [name]: previous }],
      truncated: false,
    },
    note: null,
    trend: { current: [...sample.days], previous: [...sample.daysBefore] },
  };
}

/** A number for a metric the samples above don't cover, so a tile someone chose still draws. */
function plain(name: string): Sample {
  return {
    metric: tileOf(name),
    current: 1234,
    previous: 1180,
    days: [160, 171, 182, 197, 186, 168, 170],
    daysBefore: [158, 162, 171, 186, 178, 162, 163],
  };
}

/** The metric as its tile names it: from the samples above, or else from Acme's metric list. */
export function tileOf(name: string): HomeMetrics["metrics"][number] {
  const sample = SAMPLES.find(({ metric }) => metric.name === name);
  const listed = ACME_METRICS.metrics.find((metric) => metric.name === name);
  return (
    sample?.metric ?? {
      name,
      icon: listed?.icon ?? "chart-line",
      title: listed?.title ?? name,
      ...(listed?.better === undefined ? {} : { better: listed.better }),
    }
  );
}

/** What home.metric.run returns for one of Acme's metrics, complete up to 6 AM that Friday. */
export async function sampleHomeMetric(name: string): Promise<HomeMetricAnswer> {
  const sample = SAMPLES.find(({ metric }) => metric.name === name) ?? plain(name);
  return Promise.resolve({ ...resultOf(sample), asOf: "2026-11-06T11:00:00Z" });
}

type HomeCommands = Pick<Api, "listHomeMetrics" | "runHomeMetric" | "setHome">;

/** The 4 completed weeks before the stories' Friday, whose week began Monday, Nov 2. */
const WEEKS: HomeMetrics["period"] = {
  current: { first: "2026-10-05", last: "2026-11-01" },
  previous: { first: "2026-09-07", last: "2026-10-04" },
};

/** Those weeks with the current one so far, through Thursday, against the same days before. */
const WEEKS_SO_FAR: Pick<HomeMetrics, "period" | "inProgress"> = {
  period: {
    current: { first: "2026-10-05", last: "2026-11-05" },
    previous: { first: "2026-08-31", last: "2026-10-01" },
  },
  inProgress: {
    unit: "week",
    days: { first: "2026-11-02", last: "2026-11-05" },
    compared: { first: "2026-09-28", last: "2026-10-01" },
  },
};

/**
 * The days a choice of weeks or months covers. The samples only know these weeks, so every choice
 * shows them, with the current week when the choice includes one.
 */
function daysOf(
  range: HomeRange | undefined,
): Pick<HomeMetrics, "period" | "range" | "inProgress"> {
  if (range === undefined) {
    return { period: PERIOD };
  }
  return range.current ? { ...WEEKS_SO_FAR, range } : { period: WEEKS, range };
}

/**
 * Home's metric commands over the samples, which remember a choice as the stack's database
 * would. Each call makes its own, so one story's choice doesn't reach another's.
 */
export function sampleHome(): HomeCommands {
  let chosen: readonly string[] | undefined;
  let range: HomeRange | undefined;
  const home = async (): Promise<HomeMetrics> =>
    Promise.resolve({
      ...SAMPLE_HOME_METRICS,
      ...daysOf(range),
      metrics: chosen?.map(tileOf) ?? SAMPLE_HOME_METRICS.metrics,
      chosen: chosen !== undefined,
    });
  return {
    listHomeMetrics: home,
    runHomeMetric: sampleHomeMetric,
    setHome: async (change) => {
      if (change.metrics !== undefined) {
        chosen = change.metrics ?? undefined;
      }
      if (change.range !== undefined) {
        range = change.range ?? undefined;
      }
      return home();
    },
  };
}
