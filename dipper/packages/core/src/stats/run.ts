// Every statistics command reads Cube itself under the caller's access, for at most 30 seconds. The
// calculation over the rows then has 30 seconds of its own, once it has its turn.
import type { Static } from "typebox";
import type { Context } from "../command.ts";
import { loadQuery, membersOf } from "../cube/client.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { requestFor } from "../query/request.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { addDays, addUnits } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { lastDay } from "../events/event.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { eventsBetween } from "../events/file.ts";
import { within } from "../upstream.ts";
import { calculate, type StatisticsCaller } from "./client.ts";
import { checkTraits, customerRows } from "./customers.ts";
import { axisOf, candidateSeasons, checkSpacing, checkValues, completeRows } from "./periods.ts";
import type {
  AnalysisResult,
  ClusterInput,
  CompareInput,
  CorrelateInput,
  DriversInput,
  SeriesInput,
  StatisticsRequest,
} from "./schema.ts";

type SeriesIntent =
  | (Static<typeof CorrelateInput> & { readonly method: "correlate" })
  | (Static<typeof SeriesInput> & { readonly method: "trend" | "anomaly" })
  | (Pick<Static<typeof CompareInput>, "query" | "value" | "includeIncomplete"> & {
      readonly method: "compare";
      readonly baseline: CubeQuery;
    });
type CustomerIntent =
  | (Static<typeof ClusterInput> & { readonly method: "cluster" })
  | (Static<typeof DriversInput> & { readonly method: "drivers" });
type StatisticsIntent = SeriesIntent | CustomerIntent;
type BoundedContext = Context & {
  /** Fires when reading Cube has taken too long, or the caller stops waiting. */
  readonly signal: AbortSignal;
  readonly sandbox: Sandbox;
  /** The caller alone, so the calculation isn't held to the reads' deadline. */
  readonly caller: StatisticsCaller;
};

interface PreparedStatistics {
  readonly asOf: string | null;
  readonly rows: QueryResult["rows"];
  readonly warnings: string[];
  readonly body: StatisticsRequest;
}

/** One deadline for all of a command's reads, rather than another 30 seconds for each. */
export function bounded(context: Context): BoundedContext {
  if (context.sandbox === undefined) {
    throw sandboxUnavailableError(context, "Statistics");
  }
  return {
    ...context,
    sandbox: context.sandbox,
    signal: within(30_000, context.signal),
    caller: { owner: context.person.email, signal: context.signal },
  };
}

export async function runStatistics(
  input: StatisticsIntent,
  context: BoundedContext,
): Promise<{ result: AnalysisResult; asOf: string | null }> {
  const fields = fieldsOf(input);
  validateSelection(input, fields);
  checkTimeAxis(input.method, input.query);
  const queries = input.method === "compare" ? [input.query, input.baseline] : [input.query];
  const asOf = await coverageOf(context, queries.flatMap(membersOf));
  const prepared =
    input.method === "cluster" || input.method === "drivers"
      ? await prepareCustomers(input, fields, context, asOf)
      : await prepareSeries(input, fields, context, asOf);
  const result = await calculate(context.sandbox, prepared.body, context.caller);
  result.warnings.push(...prepared.warnings);
  if (input.query.limit !== undefined) {
    result.warnings.push("The query has a row limit, so this describes only the rows within it.");
  }
  if (input.method === "anomaly") {
    await attachEvents(result, prepared.rows, input.query, context);
  }
  return { result, asOf: prepared.asOf };
}

function fieldsOf(input: StatisticsIntent): readonly string[] {
  switch (input.method) {
    case "correlate":
      return [input.value, input.other];
    case "trend":
    case "anomaly":
    case "compare":
      return [input.value];
    case "cluster":
      return input.traits;
    case "drivers":
      return [input.group, ...input.traits];
  }
}

function validateSelection(input: StatisticsIntent, fields: readonly string[]): void {
  const selected = new Set([...(input.query.measures ?? []), ...(input.query.dimensions ?? [])]);
  if (fields.some((field) => !selected.has(field))) {
    throw new CommandError("invalid_input", "Every analyzed field must be selected in the query.");
  }
  if ("key" in input && fields.includes(input.key)) {
    throw new CommandError("invalid_input", "Customer keys cannot be traits or group selectors.");
  }
}

async function prepareCustomers(
  input: CustomerIntent,
  fields: readonly string[],
  context: Context,
  asOf: string | null,
): Promise<PreparedStatistics> {
  const read = afterCoverage(context, asOf);
  const loaded = await customerRows(input.query, { key: input.key, fields }, read.context);
  // Drivers leaves the trait that defines the group out of the ranking.
  const defining = input.method === "drivers" ? input.group : undefined;
  checkTraits(
    loaded.rows,
    input.traits.filter((trait) => trait !== defining),
  );
  const common = { rows: loaded.rows, traits: input.traits };
  const body: StatisticsRequest =
    input.method === "drivers"
      ? { ...common, method: input.method, group: input.group, group_value: input.groupValue }
      : { ...common, method: input.method };
  return { ...loaded, body, asOf: read.asOf };
}

async function prepareSeries(
  input: SeriesIntent,
  fields: readonly string[],
  context: Context,
  asOf: string | null,
): Promise<PreparedStatistics> {
  const label = input.method === "compare" ? "The current query" : "The query";
  const loaded = await seriesRows(input, context, { fields, label, asOf });
  const common = {
    rows: projectRows(loaded.rows, fields),
    value: input.value,
    value_title: titleOf(input.value, loaded.columns),
    unit: axisOf(input.query)?.unit,
  };
  if (input.method === "compare") {
    const baseline = await seriesRows({ ...input, query: input.baseline }, context, {
      fields,
      label: "The baseline query",
      asOf,
    });
    return {
      asOf: loaded.asOf === null ? null : baseline.asOf,
      rows: loaded.rows,
      warnings: [...loaded.warnings, ...baseline.warnings],
      body: { ...common, method: input.method, baseline: projectRows(baseline.rows, fields) },
    };
  }
  if (input.method === "correlate") {
    return {
      ...loaded,
      body: {
        ...common,
        method: input.method,
        other: input.other,
        other_title: titleOf(input.other, loaded.columns),
        lag: input.lag,
      },
    };
  }
  const seasons =
    input.seasons === undefined
      ? { candidate_seasons: candidateSeasons(input.query) }
      : { seasons: input.seasons };
  return { ...loaded, body: { ...common, method: input.method, ...seasons } };
}

/** One query's periods, refused by name when any is missing, repeated, or empty. */
async function seriesRows(
  input: Pick<SeriesIntent, "query" | "includeIncomplete">,
  context: Context,
  check: {
    readonly fields: readonly string[];
    readonly label: string;
    readonly asOf: string | null;
  },
) {
  // A separately built summary can contain a partial day even on a model
  // without coverage. Check each side before applying any calendar cutoff.
  const freshRows = { usedRollup: false };
  const data = await loadQuery({ ...context.cube, freshRows }, requestFor(context, input.query));
  const asOf = freshRows.usedRollup ? null : check.asOf;
  const summary = freshRows.usedRollup && axisOf(input.query) !== undefined;
  const warning = `${check.label} used a separately built summary. Dipper cannot verify which periods are complete.`;
  if (summary && input.includeIncomplete !== true) {
    throw new CommandError(
      "invalid_input",
      `${warning} Set includeIncomplete to true only if you want to include unfinished periods.`,
    );
  }
  const result = completeRows(
    data,
    input.query,
    completeThrough(context, asOf),
    input.includeIncomplete === true,
  );
  const axis = axisOf(input.query);
  if (axis !== undefined) {
    checkSpacing(result.rows, axis, check.label);
    checkValues(result.rows, axis, check);
  }
  return {
    rows: result.rows,
    warnings: summary ? [warning] : result.warnings,
    columns: data.columns,
    asOf,
  };
}

/** Use the person's wording in the verdict. */
function titleOf(field: string, columns: QueryResult["columns"]): string | undefined {
  const column = columns.find(({ name }) => name === field);
  return column?.shortTitle ?? column?.title;
}

function projectRows(rows: QueryResult["rows"], fields: readonly string[]): QueryResult["rows"] {
  return rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field] ?? null])));
}

async function attachEvents(
  result: AnalysisResult,
  rows: QueryResult["rows"],
  query: CubeQuery,
  context: Context,
): Promise<void> {
  const axis = axisOf(query);
  if (axis === undefined) {
    return;
  }
  const visible = await eventsBetween(context, {});
  result.events = [];
  for (const point of result.table.rows) {
    const index = point["period"];
    if (typeof index !== "number") {
      continue;
    }
    const period = rows[index]?.[axis.column];
    if (typeof period !== "string") {
      continue;
    }
    point["period"] = period;
    if (point["unusual"] !== true) {
      continue;
    }
    const first = period.slice(0, 10);
    const end = addDays(addUnits(first, 1, axis.unit), -1);
    result.events.push({
      period,
      events: visible.filter((event) => event.dates.start <= end && lastDay(event) >= first),
    });
  }
  result.table.columns = result.table.columns.map((column) =>
    column.name === "period" ? { ...column, type: "time" } : column,
  );
}

function checkTimeAxis(method: StatisticsIntent["method"], query: CubeQuery): void {
  if (["trend", "anomaly", "correlate"].includes(method) && axisOf(query) === undefined) {
    throw new CommandError(
      "invalid_input",
      "Trend, anomaly, and detrended correlation need a time dimension with a granularity.",
    );
  }
}

function completeThrough(context: Context, asOf: string | null): Context {
  const until = asOf === null ? context.now() : new Date(asOf);
  return until < context.now() ? { ...context, now: () => until } : context;
}
