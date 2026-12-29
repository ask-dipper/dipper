// Home's number tiles (concept/interface.md#home): which metrics a person's Home shows, and each
// one's number over the person's dates, a date filter like an app's (home/range.ts). Use the
// team's starting layout before the fallback in dipper.config.yaml. A metric is counted by the
// date its cube names (concept/metrics.md), so one whose cube names none has no tile.
// Where the web server keeps a Home mirror, a tile is read from it, and from Cube only when the
// mirror lacks it (concept/interface.md#home-mirror).
import Type from "typebox";
import { changeOf, comparedValue, dateRangeProblems, type DateRangeValue } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { STARTER } from "../home/desk-store.ts";
import { kept } from "../kept.ts";
import { HomeVersions } from "../home/layout.ts";
import {
  homeToEdit,
  stale,
  saveHome,
  startingHome,
  replaceNumbers,
  withRange,
} from "../home/initial.ts";
import { numbers } from "../home/references.ts";
import { homePeriod, rangeOf } from "../home/range.ts";
import { datedMetrics, dayOf, readTile } from "../home/tile.ts";
import {
  DEFAULT_HOME_RANGE,
  HOME_METRICS,
  HomeMetricReading,
  HomeMetrics,
  HomeRange,
  type DatedMetric,
  type HomeMetric,
  type HomeMetricResult,
} from "../model/metric-result.ts";
import { NOTHING } from "../strict.ts";
import { mayRefreshHome } from "./home-mirror.ts";
import { personOf } from "../access/person.ts";

export const homeMetricList = defineCommand({
  name: "home.metric.list",
  description:
    "Lists the metrics on the person's home page, in order, and the days their number tiles cover and are compared with: the last 7 completed days and the 7 before them, or the date filter the person chose with home.set. The metrics are the ones the person chose, or else the team's starting numbers, which come from dipper.config.yaml until an admin sets a layout, without the ones the person's groups can't query. It runs no query; home.metric.run reads one metric's number.",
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
  description: `Changes the metrics and the days on the person's own home page. metrics chooses one to ${String(HOME_METRICS)} metrics their groups can query, in this order, each on a cube that names its date and none a target. range chooses the dates the number tiles cover, as any value an app's date filter takes, with the period to compare with in it. Set compare unless the person wants no comparison. Null is all dates. The default is ${JSON.stringify(DEFAULT_HOME_RANGE)}. A choice left out stays as it is. It changes nobody else's home page, and returns the home page's metrics and days as home.metric.list does.`,
  input: Type.Object(
    {
      expected: Type.Optional(HomeVersions),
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
          { description: "The metrics, in order, or null for the team's starting numbers." },
        ),
      ),
      range: Type.Optional(
        Type.Union(HomeRange.anyOf, { description: "The date filter, or null for all dates." }),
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
  example: {
    metrics: ["sales.net_revenue", "orders.count"],
    range: { operator: "in_current", unit: "month", compare: "previous_period" },
  },
  run: async ({ metrics, range, expected }, context) => {
    if (metrics === undefined && range === undefined) {
      throw new CommandError("invalid_input", "Choose numbers or days to change.");
    }
    kept(context.homeDesks, "Each person's choices for Home are");
    if (metrics !== undefined && metrics !== null) {
      await refuseUnplaced(context, metrics);
    }
    if (range !== undefined && range !== null) {
      refuseMisdated(range, context.weekStart);
    }
    await saveChoices(context, metrics, range, expected);
    return { result: await homeOf(context) };
  },
});

async function saveChoices(
  context: Context,
  metrics: string[] | null | undefined,
  range: HomeRange | undefined,
  expected: HomeVersions | undefined,
): Promise<void> {
  const current = await homeToEdit(context);
  if (
    expected !== undefined &&
    (current.version !== expected.version || current.starterVersion !== expected.starterVersion)
  ) {
    stale();
  }
  let data = current.data;
  if (metrics !== undefined) {
    const names = metrics ?? numbers((await startingHome(context, current)).layout.items);
    data = { ...data, layout: replaceNumbers(data.layout, names), chosen: metrics !== null };
  }
  await saveHome(context, current.version, range === undefined ? data : withRange(data, range));
}

/** Refuses dates the schema can't, such as a week that starts on another day than the client's. */
function refuseMisdated(range: DateRangeValue, weekStart: Context["weekStart"]): void {
  const problems = dateRangeProblems(range, weekStart);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/** Refuses metrics that can't be on Home or Pulse, before anything changes. */
export async function refuseUnplaced(
  context: Context,
  metrics: readonly string[],
  surface = "Home",
): Promise<void> {
  const meta = await visibleMeta(context);
  const dated = new Set(datedMetrics(meta, metrics).map(({ name }) => name));
  const refused = metrics.filter((name) => !dated.has(name));
  if (refused.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${refused.join(", ")} can't be on your ${surface}. Choose metrics your groups can query, on cubes that name their date.`,
    );
  }
}

async function numbersOn(context: Context) {
  const [mine, team] = await Promise.all([
    context.homeDesks?.metrics.get(personOf(context)),
    context.homeDesks?.metrics.get(STARTER),
  ]);
  const defaults = team?.metrics ?? context.homeMetrics ?? [];
  return {
    defaults,
    names: mine?.metrics ?? defaults,
    range: rangeOf(mine),
    chosen: mine?.chosen === true,
  };
}

/** Only show visible numbers. Keep a hidden number on the desktop in case access returns. */
async function homeOf(context: Context): Promise<HomeMetrics> {
  const [meta, { names, defaults, range, chosen }] = await Promise.all([
    visibleMeta(context),
    numbersOn(context),
  ]);
  const dated = new Map(
    datedMetrics(meta, [...names, ...defaults]).map((metric) => [metric.name, metric]),
  );
  const metrics = names.flatMap((name) => {
    const metric = dated.get(name);
    return metric === undefined ? [] : [tileOf(metric)];
  });
  return {
    metrics: metrics.slice(0, HOME_METRICS),
    range,
    period: homePeriod(range, dayOf(context)),
    chosen:
      chosen ||
      JSON.stringify(names.filter((name) => dated.has(name))) !==
        JSON.stringify(defaults.filter((name) => dated.has(name))),
    canChoose: context.homeDesks !== undefined,
    canRefresh: context.homeMirror !== undefined && mayRefreshHome(context),
  };
}

export const homeMetricRun = defineCommand({
  name: "home.metric.run",
  description:
    "Reads one metric as its number tile on the home page shows it: its value over the dates home.metric.list names, and over the period they are compared with if any, counted by the date its cube names, with its value in each day, week or month of both for the tile's small line, and its change in percent or points with whether that is good or bad. A metric whose cube names no date can't be read this way. On the web server the tile comes from the Home mirror, as Cube answered it at the last refresh, and asOf says how complete that data was.",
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
    const range = await context.homeDesks?.metrics.getRange(personOf(context));
    return readMirroredNumber(context, metric, rangeOf({ range }));
  },
});

export async function readMirroredNumber(
  context: Context,
  metric: string,
  range: HomeRange,
): Promise<{ result: HomeMetricReading; asOf: string | null }> {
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
}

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
