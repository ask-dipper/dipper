// Runs one of an app's datasets, with the comparison period when the viewer picked one: a Cube
// dataset in Cube, and a derived dataset over the datasets it reads (derived-run.ts). A function gets
// them as function.run would read them, whatever the page shows (concept/datasets.md#function-datasets).
import type { Context } from "../command.ts";
import { loadEveryRow } from "../cube/all-rows.ts";
import { checkMembers, loadQuery, type LoadRequest } from "../cube/client.ts";
import { requestFor } from "../query/request.ts";
import { ROW_LIMIT, SQL_ROW_LIMIT, type Filter, type QueryResult } from "../cube/schema.ts";
import { todayIn } from "../dates/calendar.ts";
import { describeDates, inputDates, resolveComparison } from "../dates/compare.ts";
import type { Compare, DateRangeValue } from "../dates/expression.ts";
import {
  type Resolved,
  type DatasetResult,
  type DatasetSlice,
  type SparklineSource,
  compares,
  isDateInputRef,
  isDerived,
  isPython,
  parseFixedDateRange,
  type App,
  type CubeDataset,
  type DerivedDataset,
} from "@dipper/contracts";
import { sqlTurns } from "../derived/sql-turns.ts";
import { CommandError } from "../errors.ts";
import { readTable } from "../functions/tables.ts";
import { fillBuckets, zeroEmptySums, type BucketCalendar } from "./buckets.ts";
import { clockIn } from "../dates/grain.ts";
import { inputValues, type InputValue } from "./inputs.ts";
import {
  cubeQuery,
  dateKey,
  datesOf,
  FIXED_DATE_KEY,
  isDates,
  type ResolvedValue,
} from "./query.ts";
import { runDerived, sqlOver, type DerivedRun, type Ran } from "./derived-run.ts";
import { functionOver } from "./function-over.ts";
import { findDataset } from "./run-find.ts";
import { keptResult } from "./analysis/kept.ts";
import { shownTo, type CheckMetrics } from "./analysis/reader.ts";
import { frozenResult, isFrozen } from "./slides-frozen.ts";
import { sliceFilters, splitDataset, unsplittable } from "./split.ts";
import { totalsDataset } from "./totals.ts";
import { bucketed, sparklineBucket, unbucketable } from "./sparkline.ts";
import { renameWeekColumn } from "./weeks.ts";

export interface DatasetRequest {
  readonly app: App;
  readonly dataset: string;
  /** The viewer's input values. Missing inputs take their defaults. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** Literal dimension equality filters added for ad-hoc driver-tree exploration. */
  readonly slice?: readonly DatasetSlice[] | undefined;
  /** Run the function drafts the person can see, as for an app's own draft. */
  readonly draft?: boolean | undefined;
  /** The most rows of a Cube dataset to return, for one that is shown rather than on a page. Adds no buckets. */
  readonly most?: number | undefined;
}

/** What a dataset reads for the viewer's inputs: the current period, and the comparison if any. */
export interface DatasetPlan {
  readonly current: Readonly<Record<string, ResolvedValue>>;
  readonly comparison?: {
    readonly compare: Compare;
    readonly dates: Resolved;
    readonly inputs: Readonly<Record<string, ResolvedValue>>;
  };
  /** Why there is no comparison, when the viewer asked for one. */
  readonly note: string | null;
}

/**
 * Works out a Cube dataset's queries from the viewer's inputs, in the client's calendar. The
 * comparison is planned for a dataset with `compare: true`, or when a derived dataset that
 * compares reads it.
 */
export function planDataset(
  context: Context,
  request: DatasetRequest,
  dataset: CubeDataset,
  compare = dataset.compare === true,
): DatasetPlan {
  const values = inputValues(request.app, request.inputs, context.weekStart);
  const today = todayIn(context.timezone, context.now());
  const current = resolvedWithFixedDate(dataset, values, today, context);
  const { comparison, note }: Plan = compare
    ? planComparison(dataset, values, today, context)
    : { note: null };
  return {
    current,
    ...(comparison === undefined
      ? {}
      : {
          comparison: {
            ...comparison,
            inputs: { ...current, ...datesFor(dataset, comparison.dates) },
          },
        }),
    note,
  };
}

/** The request to Cube for one period of the dataset. */
export function loadRequest(
  context: Context,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, ResolvedValue>>,
  extraFilters: readonly Filter[] = [],
): LoadRequest {
  return requestFor(context, cubeQuery(dataset, inputs, context.weekStart, extraFilters));
}

/**
 * Cube's rows as apps read them: a custom week named like Cube's week, and counts and sums over
 * no rows as 0. With fill, also a row for each bucket Cube left out, which needs every row at once.
 */
export function asRead(
  context: Context,
  plan: { readonly dataset: CubeDataset; readonly inputs: Readonly<Record<string, ResolvedValue>> },
  result: QueryResult,
  fill: boolean,
): QueryResult {
  const { dataset, inputs } = plan;
  const read = named(context, dataset, result);
  return zeroEmptySums(
    fill ? fillBuckets(dataset, datesOf(dataset, inputs), read, calendarOf(context)) : read,
  );
}

/** The rows with a custom week's column named like Cube's own week. */
function named(context: Context, { timeDimension }: CubeDataset, result: QueryResult): QueryResult {
  return timeDimension === undefined
    ? result
    : renameWeekColumn(result, timeDimension.dimension, context.weekStart);
}

function calendarOf(context: Context): BucketCalendar {
  return { weekStart: context.weekStart, clock: clockIn(context.timezone, context.now()) };
}

/** Runs a dataset for a page or a chat, with at most ROW_LIMIT rows a period after filling. */
export async function runDataset(
  context: Context,
  request: DatasetRequest,
): Promise<DatasetResult> {
  return datasetRunner(context, request)(request.dataset);
}

/** Work shared by everyone who asks for it under the same key, even at the same time. */
function sharedRuns<T>() {
  const runs = new Map<string, Promise<T>>();
  return async (key: string, start: () => Promise<T>): Promise<T> => {
    const running = runs.get(key) ?? start();
    runs.set(key, running);
    return running;
  };
}

/** Runs derived datasets for one set of input values, given how to read the datasets above. */
export function derivedRunner(
  context: Context,
  request: Omit<DatasetRequest, "dataset">,
): (name: string, dataset: DerivedDataset, upstream: DerivedRun["upstream"]) => Promise<Ran> {
  const { app, draft } = request;
  const { inputs } = app;
  const runSql = sqlTurns({ owner: context.person.email, signal: context.signal });
  return async (name, dataset, upstream) => {
    if (dataset.source === "warehouse") {
      throw onlyInAnalysis(name);
    }
    const values = inputValues(app, request.inputs, context.weekStart);
    return runDerived({
      app,
      name,
      values: resolved(values, todayIn(context.timezone, context.now()), context),
      upstream,
      calculate: isPython(dataset)
        ? functionOver(context, { app: app.id, name, dataset, inputs, draft })
        : sqlOver(dataset, inputs, runSql),
      ungoverned: isPython(dataset),
    });
  };
}

/** Refuses the person a metrics dataset they couldn't run, for rows that were read before. */
function metricsCheck(
  context: Context,
  request: Pick<DatasetRequest, "app" | "inputs">,
): CheckMetrics {
  return async (dataset) => {
    const { current } = planDataset(context, { ...request, dataset: "" }, dataset);
    return (await checkMembers(context.cube, loadRequest(context, dataset, current))).personal;
  };
}

/** A frozen deck's rows or the line under a KPI, as the person may see them. */
const frozenRead = async (
  context: Context,
  { app, dataset }: Pick<DatasetRequest, "app" | "dataset">,
  part: "rows" | "line",
): Promise<DatasetResult> =>
  frozenResult(context, app, {
    dataset,
    part,
    check: metricsCheck(context, { app, inputs: {} }),
  });

/** Reads a notebook's steps: what each last returned, as the person may see it. */
function stepReader(
  context: Context,
  request: Omit<DatasetRequest, "dataset">,
): (step: string) => Promise<DatasetResult> {
  const check = metricsCheck(context, request);
  return async (name) =>
    keptResult(context, request, name, async (result) =>
      shownTo(context, request, name, { result, check }),
    );
}

/** Reads the rows Dipper already keeps for the app: a notebook's last run, or a deck's frozen ones. */
function keptReader(
  context: Context,
  request: Omit<DatasetRequest, "dataset">,
): ((dataset: string) => Promise<DatasetResult>) | undefined {
  const { app } = request;
  if (app.analysis === true) {
    return stepReader(context, request);
  }
  return isFrozen(app)
    ? async (dataset) => frozenRead(context, { app, dataset }, "rows")
    : undefined;
}

/**
 * Runs an app's datasets for one set of input values. Components and derived datasets share
 * each read, keeping the current period alone separate from a read with a comparison. A notebook's
 * aren't run here: each gives what its last run returned (analysis/run.ts).
 */
function datasetRunner(
  context: Context,
  request: Omit<DatasetRequest, "dataset">,
): (dataset: string) => Promise<DatasetResult> {
  const { app } = request;
  const kept = keptReader(context, request);
  if (kept !== undefined) {
    return kept;
  }
  const once = sharedRuns<Ran>();
  const derived = derivedRunner(context, request);

  async function page(name: string, compare: boolean): Promise<Ran> {
    return once(`${compare ? "compared" : "current"}:${name}`, async () => {
      const dataset = findDataset(app, name);
      if (!isDerived(dataset)) {
        return runCube(context, { ...request, dataset: name }, dataset, "page", compare);
      }
      return derived(name, dataset, async (upstream) =>
        isPython(dataset)
          ? forFunction(upstream, compare, {
              includeIncomplete: dataset.source === "function" && dataset.includeIncomplete,
            })
          : forSql(upstream, compare),
      );
    });
  }

  // SQL needs every row. Only a truncated Cube result can give it more than a page holds.
  async function forSql(name: string, compare: boolean): Promise<Ran> {
    const loaded = await page(name, compare);
    const { current, comparison } = loaded.result;
    if (!current.truncated && comparison?.truncated !== true) {
      return loaded;
    }
    const dataset = findDataset(app, name);
    if (isDerived(dataset)) {
      return loaded;
    }
    return once(`sql:${compare ? "compared" : "current"}:${name}`, async () =>
      runCube(context, { ...request, dataset: name }, dataset, "sql", compare),
    );
  }

  // A function gets every row, no added zeros, and no unfinished periods. SQL in between runs
  // again over rows read this way.
  async function forFunction(name: string, compare: boolean, read: FunctionRead): Promise<Ran> {
    const dataset = findDataset(app, name);
    if (isPython(dataset) || dataset.source === "warehouse") {
      return page(name, compare);
    }
    return once(JSON.stringify(["function", compare, read, name]), async () =>
      isDerived(dataset)
        ? derived(name, dataset, async (upstream) =>
            forFunction(upstream, compare, { ...read, most: SQL_ROW_LIMIT }),
          )
        : runForFunction(context, { ...request, dataset: name }, dataset, { ...read, compare }),
    );
  }

  // compares walks the whole dependency graph. Its answer applies to every upstream, even
  // when false: a single compared upstream would have made the whole calculation compare.
  return async (name) => {
    const loaded = await once(`requested:${name}`, async () =>
      page(name, compares(app.datasets ?? {}, name)),
    );
    return loaded.result;
  };
}

/** A named dataset, or the line under a KPI or driver tree node. */
export type ComponentRead = string | (SparklineSource & Pick<DatasetRequest, "slice">);

/** One check or summary shares both the numbers and the lines, never across driver slices. */
export function componentReader(
  context: Context,
  request: Pick<DatasetRequest, "app" | "inputs" | "draft">,
): (read: ComponentRead) => Promise<DatasetResult> {
  const run = datasetRunner(context, request);
  const once = sharedRuns<DatasetResult>();
  return async (read) => {
    if (typeof read === "string") {
      return run(read);
    }
    const { dataset, slice = [] } = read;
    return read.split
      ? once(JSON.stringify([dataset, slice]), async () =>
          runSparkline(context, { ...request, dataset, slice }),
        )
      : run(dataset);
  };
}

/**
 * Runs a Cube dataset split into buckets over its dates, for a KPI's `sparkline: true`: a day, week,
 * or month each, by how long the viewer's dates are (sparkline.ts), with the comparison when the
 * dataset compares. Refuses a dataset that can't be split, such as a derived one.
 */
export async function runSparkline(
  context: Context,
  request: DatasetRequest,
): Promise<DatasetResult> {
  if (isFrozen(request.app)) {
    return frozenRead(context, request, "line");
  }
  const dataset = findDataset(request.app, request.dataset);
  const problem = unbucketable(request.dataset, dataset);
  if (problem !== undefined || isDerived(dataset)) {
    throw new CommandError(
      "invalid_input",
      `No sparkline: ${problem ?? "it can't be split by date."}`,
    );
  }
  const { current } = planDataset(context, request, dataset, false);
  const split = bucketed(dataset, sparklineBucket(datesOf(dataset, current)));
  return (await runCube(context, request, split, "split")).result;
}

/**
 * Runs a scalar Cube dataset grouped by `dimension`, sorted descending by its primary measure,
 * without totals, preserving the authored segments and filters, slice filters, and comparison period.
 */
export async function runSplit(
  context: Context,
  request: DatasetRequest,
  dimension: string,
): Promise<DatasetResult> {
  if (isFrozen(request.app)) {
    throw new CommandError("invalid_input", "This deck's numbers are frozen, so they can't split.");
  }
  const dataset = findDataset(request.app, request.dataset);
  const problem = unsplittable(request.dataset, dataset);
  if (problem !== undefined || isDerived(dataset)) {
    throw new CommandError(
      "invalid_input",
      `Can't split dataset ${request.dataset}: ${problem ?? "unsupported dataset."}`,
    );
  }
  const split = splitDataset(dataset, dimension);
  return (await runCube(context, request, split, "split")).result;
}

/** checkApp keeps these out of any other app, so only an app nobody checked gets here. */
const onlyInAnalysis = (name: string): CommandError =>
  new CommandError(
    "invalid_input",
    `Dataset ${name} reads the warehouse, which only a notebook can.`,
  );

/** A page may need table totals, a split never does, and SQL needs every row. */
export async function runCube(
  context: Context,
  request: DatasetRequest,
  dataset: CubeDataset,
  purpose: "page" | "split" | "sql",
  compare?: boolean,
): Promise<Ran> {
  const plan = planDataset(context, request, dataset, compare);
  const { comparison } = plan;
  const extraFilters = sliceFilters(request.slice);
  const limit = purpose === "sql" ? SQL_ROW_LIMIT : ROW_LIMIT;
  const load = async (inputs: Readonly<Record<string, ResolvedValue>>): Promise<QueryResult> => {
    const asked = loadRequest(context, dataset, inputs, extraFilters);
    // Charts take their series' order and colors from the rows, so ties can't move between loads.
    const result = await (purpose === "sql"
      ? loadEveryRow(context.cube, asked)
      : loadQuery(context.cube, asked, { breakTies: true, most: request.most }));
    // Buckets added to capped rows could push out rows Cube sent.
    const read = asRead(context, { dataset, inputs }, result, request.most === undefined);
    return read.rows.length > limit
      ? { ...read, rows: read.rows.slice(0, limit), truncated: true }
      : read;
  };
  const [main, prior, totals] = await Promise.all([
    load(plan.current),
    comparison && load(comparison.inputs),
    purpose === "page" ? loadTotals(context, request, dataset, plan.current) : undefined,
  ]);
  const { result, compared } = ranOf(dataset, plan, main, prior);
  return { result: { ...result, ...(totals === undefined ? {} : { totals }) }, compared };
}

interface FunctionRead {
  /** Keep unfinished periods, and allow gaps between them. */
  readonly includeIncomplete?: boolean | undefined;
  /** The most rows to read. Unset, what one function's table may have. */
  readonly most?: number;
}

/** A Cube dataset as function.run reads its own tables (functions/tables.ts). */
async function runForFunction(
  context: Context,
  request: DatasetRequest,
  dataset: CubeDataset,
  { compare, includeIncomplete = false, most }: FunctionRead & { readonly compare: boolean },
): Promise<Ran> {
  const plan = planDataset(context, request, dataset, compare);
  const { comparison } = plan;
  const load = async (inputs: Readonly<Record<string, ResolvedValue>>) => {
    const query = cubeQuery(dataset, inputs, context.weekStart, sliceFilters(request.slice));
    const table = { query, includeIncomplete };
    const read = await readTable(context, request.dataset, table, most);
    return { ...named(context, dataset, { ...read, truncated: false }), warnings: read.warnings };
  };
  const [main, prior] = await Promise.all([
    load(plan.current),
    comparison && load(comparison.inputs),
  ]);
  return {
    ...ranOf(dataset, plan, main, prior),
    warnings: [...main.warnings, ...(prior?.warnings ?? [])],
  };
}

/** Both periods' rows as the dataset's result. */
function ranOf(
  dataset: CubeDataset,
  { current, comparison, note }: DatasetPlan,
  main: QueryResult,
  prior: QueryResult | undefined,
): Ran {
  const dates = datesOf(dataset, current);
  return {
    result: {
      columns: main.columns,
      current: {
        dates: dates === null ? null : describeDates(dates),
        rows: main.rows,
        truncated: main.truncated,
      },
      comparison:
        comparison === undefined || prior === undefined
          ? null
          : {
              compare: comparison.compare,
              dates: describeDates(comparison.dates),
              rows: prior.rows,
              truncated: prior.truncated,
            },
      note,
    },
    compared: comparison === undefined ? undefined : datesFor(dataset, comparison.dates),
  };
}

/**
 * The current period's totals, when one of the app's tables over the dataset shows Cube's
 * (concept/apps.md#totals): the dataset's measures without its grouping, as one row.
 */
async function loadTotals(
  context: Context,
  request: DatasetRequest,
  grouped: CubeDataset,
  inputs: DatasetPlan["current"],
): Promise<QueryResult["rows"][number] | undefined> {
  const dataset = totalsDataset(request.app, request.dataset, grouped);
  if (dataset === undefined) {
    return undefined;
  }
  const result = await loadQuery(context.cube, loadRequest(context, dataset, inputs));
  return asRead(context, { dataset, inputs }, result, false).rows[0] ?? {};
}

/** The input values with each date range's dates worked out. */
function resolved(
  values: Readonly<Record<string, InputValue>>,
  today: string,
  context: Context,
): Record<string, ResolvedValue> {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      isDates(value) ? inputDates(value, today, context.weekStart) : value,
    ]),
  );
}

interface Plan {
  readonly comparison?: { readonly compare: Compare; readonly dates: Resolved };
  readonly note: string | null;
}

function fixedDateOf(dataset: CubeDataset): DateRangeValue | undefined {
  const ref = dataset.timeDimension?.dateRange;
  return ref === undefined || isDateInputRef(ref) ? undefined : parseFixedDateRange(ref);
}

function resolvedWithFixedDate(
  dataset: CubeDataset,
  values: Readonly<Record<string, InputValue>>,
  today: string,
  context: Context,
): Record<string, ResolvedValue> {
  const current = resolved(values, today, context);
  const fixed = fixedDateOf(dataset);
  if (fixed !== undefined) {
    current[FIXED_DATE_KEY] = inputDates(fixed, today, context.weekStart);
  }
  return current;
}

function comparisonValueOf(
  dataset: CubeDataset,
  values: Readonly<Record<string, InputValue>>,
): DateRangeValue | undefined {
  const ref = dataset.timeDimension?.dateRange;
  if (ref === undefined) {
    return undefined;
  }
  if (!isDateInputRef(ref)) {
    return parseFixedDateRange(ref);
  }
  const value = values[ref.slice(1)];
  return isDates(value) ? value : undefined;
}

/** The period the viewer's date input or fixed range names, for a dataset that compares. */
function planComparison(
  dataset: CubeDataset,
  values: Readonly<Record<string, InputValue>>,
  today: string,
  context: Context,
): Plan {
  const value = comparisonValueOf(dataset, values);
  if (value?.compare === undefined) {
    return { note: null };
  }
  const result = resolveComparison(value, value.compare, today, context.weekStart);
  if (!result.ok) {
    return { note: result.reason };
  }
  return {
    comparison: { compare: value.compare, dates: { match: "in", spans: [result.comparison] } },
    note: null,
  };
}

/** The dataset's date input or fixed-range slot, holding these dates. */
function datesFor(dataset: CubeDataset, dates: Resolved): Record<string, ResolvedValue> {
  const key = dateKey(dataset);
  return key === undefined ? {} : { [key]: dates };
}
