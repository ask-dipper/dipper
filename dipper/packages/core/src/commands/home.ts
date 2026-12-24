// Home's number tiles (concept/interface.md#home): which metrics a person's Home shows, and each
// one's number over the last 7 completed days against the 7 before. Until a person chooses their
// own, the metrics are the client's, from `home.metrics` in dipper.config.yaml, and a person who
// goes back to the default gets them again. A person can also choose weeks or months in place of
// the 7 days (home/range.ts). A metric is counted
// by the date its cube names (concept/metrics.md), so one whose cube names none has no tile.
// Where the web server keeps a Home mirror, a tile is read from it, and from Cube only when the
// mirror lacks it (concept/interface.md#home-mirror).
import Type from "typebox";
import { changeOf, comparedValue } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import type { HomeMetricStore } from "../home/metrics.ts";
import { kept } from "../kept.ts";
import { homePeriods } from "../home/range.ts";
import { datedMetrics, dayOf, readTile } from "../home/tile.ts";
import {
  HOME_METRICS,
  HomeMetricReading,
  HomeMetrics,
  HomeRange,
  type DatedMetric,
  type HomeMetric,
  type HomeMetricResult,
} from "../metrics/result.ts";
import { NOTHING } from "../strict.ts";
import { mayRefreshHome } from "./home-mirror.ts";
import { personOf } from "../access/person.ts";

export const homeMetricList = defineCommand({
  name: "home.metric.list",
  description:
    "Lists the metrics on the person's home page, in order, and the days their number tiles cover and are compared with: the last 7 completed days and the 7 before them, or the weeks or months the person chose with home.set. They are the metrics the person chose, or else the client's metrics for Home from dipper.config.yaml, without the ones the person's groups can't query. It runs no query; home.metric.run reads one metric's number.",
  input: NOTHING,
  output: HomeMetrics,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async (_input, context) => ({ result: await homeOf(context) }),
});

export const homeSet = defineCommand({
  name: "home.set",
  description: `Changes the metrics and the days on the person's own home page. metrics chooses one to ${String(HOME_METRICS)} metrics their groups can query, in this order, each on a cube that names its date and none a target. range chooses the days the number tiles cover, in place of the last 7 completed days: a number of completed weeks or months, and whether to add the current one so far, through yesterday; the tiles compare them with the same length of time before, and a current week or month with the same part of the earlier one. Null puts that choice back to the default: the client's metrics for Home, or the last 7 completed days. A choice left out stays as it is. It changes nobody else's home page, and returns the home page's metrics and days as home.metric.list does.`,
  input: Type.Object(
    {
      metrics: Type.Optional(
        Type.Union(
          [
            Type.Array(Type.String({ description: "Such as sales.net_revenue." }), {
              minItems: 1,
              maxItems: HOME_METRICS,
              uniqueItems: true,
            }),
            Type.Null(),
          ],
          { description: "The metrics, in order, or null for the client's metrics for Home." },
        ),
      ),
      range: Type.Optional(
        Type.Union([HomeRange, Type.Null()], {
          description: "The weeks or months, or null for the last 7 completed days.",
        }),
      ),
    },
    { additionalProperties: false, minProperties: 1 },
  ),
  output: HomeMetrics,
  effects: "write",
  role: "viewer",
  // The choice belongs to the home page, so Claude and ChatGPT only read it, as with pins. Dipper's
  // own agent changes it when the person asks, as it pins an app.
  mcp: false,
  example: { metrics: ["sales.net_revenue", "orders.count"], range: null },
  run: async ({ metrics, range }, context) => {
    const choices = choicesOf(context);
    const person = personOf(context);
    const at = context.now().toISOString();
    if (metrics !== undefined && metrics !== null) {
      await refuseUnplaced(context, metrics);
    }
    if (metrics !== undefined) {
      await (metrics === null ? choices.clear(person) : choices.set(person, metrics, at));
    }
    if (range !== undefined) {
      await (range === null ? choices.clearRange(person) : choices.setRange(person, range, at));
    }
    return { result: await homeOf(context) };
  },
});

/** Refuses metrics that can't be on the person's Home, before anything changes. */
async function refuseUnplaced(context: Context, metrics: readonly string[]): Promise<void> {
  const meta = await visibleMeta(context);
  const dated = new Set(datedMetrics(meta, metrics).map(({ name }) => name));
  const refused = metrics.filter((name) => !dated.has(name));
  if (refused.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${refused.join(", ")} can't be on your Home. Choose metrics your groups can query, on cubes that name their date.`,
    );
  }
}

/** The store of choices, or the reason there is none. */
function choicesOf(context: Context): HomeMetricStore {
  return kept(context.homeChoices, "Each person's choices for Home are");
}

/**
 * The metrics on the person's Home: the ones they chose, or else the client's, without any their
 * groups can't query now. A choice that names one stays as it is, as a pin to a hidden app does.
 */
async function homeOf(context: Context): Promise<HomeMetrics> {
  const [meta, chosen, range] = await Promise.all([
    visibleMeta(context),
    context.homeChoices?.get(personOf(context)),
    context.homeChoices?.getRange(personOf(context)),
  ]);
  const names = chosen ?? context.homeMetrics ?? [];
  const dated = new Map(datedMetrics(meta, names).map((metric) => [metric.name, metric]));
  const metrics = names.flatMap((name) => {
    const metric = dated.get(name);
    return metric === undefined ? [] : [tileOf(metric)];
  });
  return {
    metrics: metrics.slice(0, HOME_METRICS),
    ...homePeriods(range, dayOf(context)),
    ...(range === undefined ? {} : { range }),
    chosen: chosen !== undefined,
    canChoose: context.homeChoices !== undefined,
    canRefresh: context.homeMirror !== undefined && mayRefreshHome(context),
  };
}

export const homeMetricRun = defineCommand({
  name: "home.metric.run",
  description:
    "Reads one metric as its number tile on the home page shows it: its value over the days home.metric.list names, which are the last 7 completed days or the weeks or months the person chose, and over the same length of time before them as the comparison, counted by the date its cube names, with its value on each day of both for the tile's small line, and its change in percent or points with whether that is good or bad. A metric whose cube names no date can't be read this way. On the web server the tile comes from the Home mirror, as Cube answered it at the last refresh, and asOf says how complete that data was.",
  input: Type.Object(
    { metric: Type.String({ description: "The metric's name, such as sales.net_revenue." }) },
    { additionalProperties: false },
  ),
  output: HomeMetricReading,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  // The agent answers about a metric with a query of its own.
  agent: false,
  run: async ({ metric }, context) => {
    const range = await context.homeChoices?.getRange(personOf(context));
    const key = { metric, range, today: dayOf(context).today };
    const mirrored = await context.homeMirror?.get(key);
    if (mirrored !== undefined && (await canRead(context, metric, mirrored.date))) {
      return { result: withChange(metric, mirrored.result), asOf: mirrored.asOf };
    }
    // Not mirrored, or not for this person to read from the mirror: Cube answers as the person,
    // and refuses a metric their groups can't query.
    const tile = await readTile(context, metric, range);
    await context.homeMirror?.put(key, tile, context.now().toISOString());
    return { result: withChange(metric, tile.result), asOf: tile.asOf };
  },
});

/** The tile with its change, which is worked out as it is read, so the mirror keeps no copy. */
function withChange(metric: string, result: HomeMetricResult): HomeMetricReading {
  const column = result.columns.find(({ name }) => name === metric);
  const source = { dataset: "", field: metric, row: 0 };
  const change =
    column === undefined
      ? null
      : changeOf(
          column,
          comparedValue(source, result.current.rows),
          comparedValue(source, result.comparison?.rows ?? []),
        );
  return change === null ? result : { ...result, change };
}

/**
 * Whether the person's groups can query the metric by the date a mirrored tile was counted by, as
 * the model stands now. Otherwise the mirror isn't theirs to read, or the metric's date changed.
 */
async function canRead(context: Context, metric: string, date: string): Promise<boolean> {
  const meta = await visibleMeta(context);
  return datedMetrics(meta, [metric]).some((each) => each.date === date);
}

function tileOf({ name, icon, title, description, better }: DatedMetric): HomeMetric {
  return {
    name,
    icon,
    title,
    ...(description === undefined ? {} : { description }),
    ...(better === undefined ? {} : { better }),
  };
}
