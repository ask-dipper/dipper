// Runs one of an app's datasets, with the comparison period when the viewer picked one: a Cube
// dataset in Cube, and a derived dataset over the datasets it reads (derived-run.ts).
import type { Context } from "../command.ts";
import { loadEveryRow } from "../cube/all-rows.ts";
import { loadQuery, type LoadRequest } from "../cube/client.ts";
import { requestFor } from "../query/request.ts";
import { ROW_LIMIT, SQL_ROW_LIMIT, type Filter, type QueryResult } from "../cube/schema.ts";
import { todayIn } from "../dates/calendar.ts";
import { inputDates, resolveComparison } from "../dates/compare.ts";
import type { Compare, DateRangeValue } from "../dates/expression.ts";
import {
  periodOf,
  type Resolved,
  type DatasetResult,
  type DatasetSlice,
  type Dates,
  compares,
  isDateInputRef,
  isDerived,
  parseFixedDateRange,
  type App,
  type CubeDataset,
} from "@dipper/contracts";
import { sqlTurns } from "../derived/sql-turns.ts";
import { CommandError } from "../errors.ts";
import { fillBuckets, zeroEmptySums, type BucketCalendar } from "./buckets.ts";
import { clockIn } from "../dates/grain.ts";
import { inputValues, type InputValue } from "./inputs.ts";
import { cubeQuery, datesOf, FIXED_DATE_KEY, type ResolvedValue } from "./query.ts";
import { runDerived, type Ran } from "./derived-run.ts";
import { findDataset } from "./run-find.ts";
import { sliceFilters, splitDataset, unsplittable } from "./split.ts";
import { totalsDataset } from "./totals.ts";
import { bucketed, sparklineBucket, unbucketable } from "./sparkline.ts";
import { renameWeekColumn } from "./weeks.ts";

export { findDataset };

export interface DatasetRequest {
  readonly app: App;
  readonly dataset: string;
  /** The viewer's input values. Missing inputs take their defaults. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** Literal dimension equality filters added for ad-hoc driver-tree exploration. */
  readonly slice?: readonly DatasetSlice[] | undefined;
}

/** What a dataset reads for the viewer's inputs: the current period, and the comparison if any. */
export interface DatasetPlan {
  readonly dataset: CubeDataset;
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
    dataset,
    current,
    ...(comparison === undefined
      ? {}
      : { comparison: { ...comparison, inputs: withDates(dataset, current, comparison.dates) } }),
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
  const dimension = dataset.timeDimension?.dimension;
  const named =
    dimension === undefined ? result : renameWeekColumn(result, dimension, context.weekStart);
  return zeroEmptySums(
    fill ? fillBuckets(dataset, datesOf(dataset, inputs), named, calendarOf(context)) : named,
  );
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

/**
 * Runs an app's datasets for one set of input values. Components and derived datasets share
 * each read, keeping the current period alone separate from a read with a comparison.
 */
export function datasetRunner(
  context: Context,
  request: Omit<DatasetRequest, "dataset">,
): (dataset: string) => Promise<DatasetResult> {
  const { app } = request;
  const runs = new Map<string, Promise<Ran>>();
  const runSql = sqlTurns({ owner: context.person.email, signal: context.signal });

  // Share the work even when two components ask at the same time.
  async function once(key: string, start: () => Promise<Ran>): Promise<Ran> {
    const running = runs.get(key) ?? start();
    runs.set(key, running);
    return running;
  }

  async function page(name: string, compare: boolean): Promise<Ran> {
    return once(`${compare ? "compared" : "current"}:${name}`, async () => {
      const dataset = findDataset(app, name);
      if (!isDerived(dataset)) {
        return runCube(context, { ...request, dataset: name }, dataset, "page", compare);
      }
      const values = inputValues(app, request.inputs, context.weekStart);
      return runDerived({
        app,
        name,
        dataset,
        values: resolved(values, todayIn(context.timezone, context.now()), context),
        upstream: async (upstream) => forSql(upstream, compare),
        runSql,
      });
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

  // compares walks the whole dependency graph. Its answer applies to every upstream, even
  // when false: a single compared upstream would have made the whole calculation compare.
  return async (name) => {
    const loaded = await once(`requested:${name}`, async () =>
      page(name, compares(app.datasets ?? {}, name)),
    );
    return loaded.result;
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

/** A page may need table totals, a split never does, and SQL needs every row. */
async function runCube(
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
      : loadQuery(context.cube, asked, { breakTies: true }));
    const read = asRead(context, { dataset, inputs }, result, true);
    return read.rows.length > limit
      ? { ...read, rows: read.rows.slice(0, limit), truncated: true }
      : read;
  };
  const [main, prior, totals] = await Promise.all([
    load(plan.current),
    comparison && load(comparison.inputs),
    purpose === "page" ? loadTotals(context, request, plan) : undefined,
  ]);
  const dates = datesOf(dataset, plan.current);
  const result: DatasetResult = {
    columns: main.columns,
    current: {
      dates: dates === null ? null : describe(dates),
      rows: main.rows,
      truncated: main.truncated,
    },
    comparison:
      comparison === undefined || prior === undefined
        ? null
        : {
            compare: comparison.compare,
            dates: describe(comparison.dates),
            rows: prior.rows,
            truncated: prior.truncated,
          },
    note: plan.note,
    ...(totals === undefined ? {} : { totals }),
  };
  return {
    result,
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
  plan: DatasetPlan,
): Promise<QueryResult["rows"][number] | undefined> {
  const dataset = totalsDataset(request.app, request.dataset, plan.dataset);
  if (dataset === undefined) {
    return undefined;
  }
  const inputs = plan.current;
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
      typeof value !== "object" || value === null || Array.isArray(value) || "op" in value
        ? value
        : inputDates(value, today, context.weekStart),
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
  const value = values[ref.slice(1)] ?? null;
  if (typeof value !== "object" || value === null || Array.isArray(value) || "op" in value) {
    return undefined;
  }
  return value;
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

/** The values with the dataset's date input replaced. */
function withDates(
  dataset: CubeDataset,
  values: Readonly<Record<string, ResolvedValue>>,
  dates: Resolved,
): Record<string, ResolvedValue> {
  return { ...values, ...datesFor(dataset, dates) };
}

/** The dataset's date input or fixed-range slot, holding these dates. */
function datesFor(dataset: CubeDataset, dates: Resolved): Record<string, ResolvedValue> {
  const ref = dataset.timeDimension?.dateRange;
  if (ref === undefined) {
    return {};
  }
  return { [isDateInputRef(ref) ? ref.slice(1) : FIXED_DATE_KEY]: dates };
}

function describe(dates: Resolved): Dates {
  return { match: dates.match, periods: "spans" in dates ? dates.spans.map(periodOf) : [] };
}
