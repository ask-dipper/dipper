// One of Home's number tiles, read from Cube (concept/interface.md#home): the metric's number over
// the days the tile covers and the days before, and its value on each of those days.
import { checkApp } from "../apps/check.ts";
import type { DatasetResult, App } from "@dipper/contracts";
import { runDataset } from "../apps/run.ts";
import type { Context } from "../command.ts";
import { loadMeta, type Meta } from "../cube/client.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { modelGroups } from "../cube/request.ts";
import { todayIn } from "../dates/calendar.ts";
import type { DateRangeValue } from "../dates/expression.ts";
import { CommandError } from "../errors.ts";
import type { MirroredTile } from "./mirror/store.ts";
import { homeDates, type HomeDay } from "./range.ts";
import { metricDescriptions } from "../model/metric-list.ts";
import { canBeOnHome, type DatedMetric, type HomeRange } from "../model/metric-result.ts";

/** The names of a tile's datasets, its number and that number day by day, and of the input that holds its days. */
const METRIC = "metric";
const DAILY = "daily";
const DAYS = "days";

/** The model's metrics that can be on Home. */
export function datedMetrics(meta: Meta, names?: readonly string[]): DatedMetric[] {
  return metricDescriptions(meta, names).filter(canBeOnHome);
}

/**
 * What stops each of these names from being on Home, as `dipper validate` reports it. The meta is
 * the whole model's, as every group together sees it.
 */
export function homeMetricProblems(meta: Meta, names: readonly string[]): string[] {
  const all = new Map(metricDescriptions(meta, names).map((metric) => [metric.name, metric]));
  return names.flatMap((name) => {
    const metric = all.get(name);
    if (metric === undefined) {
      return [`home.metrics names ${name}, which isn't a metric in the Cube model.`];
    }
    if (metric.targetFor !== undefined) {
      return [`home.metrics names ${name}, which is a target for ${metric.targetFor}.`];
    }
    return metric.date === undefined
      ? [`home.metrics names ${name}, whose cube names no date in its meta.`]
      : [];
  });
}

/** Today in the client's time zone, and the day its weeks start on. */
export const dayOf = (context: Context): HomeDay => ({
  today: todayIn(context.timezone, context.now()),
  weekStart: context.weekStart,
});

/**
 * Reads the metric's tile from Cube as the context's person, over the last 7 completed days or
 * the range. Cube refuses a metric the person's groups can't query.
 */
export async function readTile(
  context: Context,
  metric: string,
  range: HomeRange | undefined,
): Promise<MirroredTile> {
  const date = await dateOf(context, metric);
  const app = tileApp({ metric, date, days: homeDates(range, dayOf(context)) }, context);
  // Read before the data, so the data is at least as complete.
  const asOf = await coverageOf(context, [metric, date]);
  // The days can't be added up into the number, as for a rate, so each is read on its own.
  const read = afterCoverage(context, asOf);
  const [result, days] = await Promise.all([
    runDataset(read.context, { app, dataset: METRIC, inputs: {} }),
    runDataset(read.context, { app, dataset: DAILY, inputs: {} }),
  ]);
  const trend = {
    current: valuesOf(days.current.rows, metric),
    previous: valuesOf(days.comparison?.rows ?? [], metric),
  };
  return { result: { ...result, trend }, asOf: read.asOf, date };
}

/** The metric in each row, in the rows' order, which is the days'. */
function valuesOf(rows: DatasetResult["current"]["rows"], metric: string): (number | null)[] {
  return rows.map((row) => {
    const value = row[metric];
    return typeof value === "number" ? value : null;
  });
}

/**
 * The date the metric is counted by, read from the whole model, so a metric the person's groups
 * can't query is refused as restricted when it runs, like any other.
 */
async function dateOf(context: Context, name: string): Promise<string> {
  const groups = await modelGroups(context.repoDir);
  const meta = await loadMeta(context.cube, groups, context.signal);
  const [metric] = datedMetrics(meta, [name]);
  if (metric === undefined) {
    throw new CommandError(
      "invalid_input",
      `${name} can't be on Home. It must be a metric in the Cube model that isn't a target, on a cube that names its date.`,
    );
  }
  return metric.date;
}

interface TileOf {
  readonly metric: string;
  /** The date the metric is counted by. */
  readonly date: string;
  /** The days the tile covers, with the days it is compared with. */
  readonly days: DateRangeValue;
}

/** The tile as an app of one number over the days and day by day, checked as an app file is. */
function tileApp({ metric, date, days }: TileOf, context: Context): App {
  const dateRange = `$${DAYS}`;
  const checked = checkApp(
    {
      id: "home",
      title: "Home",
      inputs: { [DAYS]: { type: "date_range", default: days } },
      datasets: {
        [METRIC]: {
          measures: [metric],
          timeDimension: { dimension: date, dateRange },
          compare: true,
        },
        [DAILY]: {
          measures: [metric],
          timeDimension: { dimension: date, granularity: "day", dateRange },
          compare: true,
        },
      },
      layout: { fill: { id: METRIC, type: "kpi", dataset: METRIC, field: metric } },
    },
    context.weekStart,
  );
  if (!checked.ok) {
    throw new Error(`Home's tile for ${metric} isn't a valid app: ${checked.problems.join(" ")}`);
  }
  return checked.app;
}
