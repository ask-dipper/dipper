// The query engine behind query.run (concept/commands.md): Cube's query format, with
// compareDateRange, ungrouped, total, and a SELECT over the rows Cube returns.
import { parseFixedDateRange, periodOf, resolveDates } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { todayIn } from "../dates/calendar.ts";
import { runSql, type SqlCaller } from "../derived/run-sql.ts";
import { CommandError } from "../errors.ts";
import type { SqlPage } from "../cube/column-page.ts";
import { collected, loadForSql, openForSql, type PagedQuery } from "../cube/all-rows.ts";
import { loadQuery, membersOf, type LoadRequest } from "../cube/client.ts";
import { needsMainThread } from "../main-thread.ts";
import { withCalendarSwitch } from "./calendar-switch.ts";
import { afterCoverage, coverageOf } from "./coverage.ts";
import { requestFor } from "./request.ts";
import {
  ROW_LIMIT,
  SQL_ROW_LIMIT,
  type DateRange,
  type LoadQuery,
  type QueryInput,
  type QueryResult,
} from "../cube/schema.ts";

/**
 * Runs a query as query.run does, for the person in the context: the coverage of what it reads,
 * then its rows.
 */
export async function runQuery(
  input: QueryInput,
  context: Context,
  covered?: { readonly asOf: string | null },
): Promise<{ readonly result: QueryResult; readonly asOf: string | null }> {
  if (input.sql !== undefined) {
    needsMainThread("DuckDB");
  }
  const effective = await withCalendarSwitch(input, context);
  const { sql: _sql, total: _total, ...query } = effective;
  const asOf = covered === undefined ? await coverageOf(context, membersOf(query)) : covered.asOf;
  const read = afterCoverage(context, asOf);
  return { result: await queryRows(effective, read.context), asOf: read.asOf };
}

/**
 * The most rows Dipper hands to Python at once: a function's table, or a query a script runs. More
 * would not fit the sandbox beside pandas.
 */
export const PYTHON_ROWS = 200_000;

/**
 * The query's rows alone. Use runQuery to pair them with their coverage. A script calculates over
 * what it gets, so it gets every row, not the first ones a page or an AI model reads.
 */
async function queryRows(input: QueryInput, context: Context): Promise<QueryResult> {
  const { sql, total, ...query } = input;
  const counted = total === true ? { total } : {};
  if (sql === undefined && context.surface.name === "sandbox") {
    return stacked(await everyRange(query, context, { ...counted, most: PYTHON_ROWS }));
  }
  if (!hasCompare(query)) {
    const request = requestFor(context, withoutCompare(query, context));
    if (sql === undefined) {
      return loadQuery(context.cube, request, counted);
    }
    const source = await openForSql(context.cube, request, counted);
    return { ...(await runSql(source, sql, callerOf(context))), ...totalOf(source) };
  }
  const ranges = checkedRanges(query).map((range) => ({
    label: rangeName(range),
    request: requestFor(context, withoutCompare(query, context, range)),
  }));
  return sql === undefined
    ? compared(ranges, context, counted)
    : comparedSql(ranges, context, sql, counted);
}

/** One date range's rows, or the whole query's when it compares none. */
export interface RangeRows {
  readonly range: string | DateRange | undefined;
  /** What the range's rows say in the compareDateRange column. Unset when nothing is compared. */
  readonly label?: string;
  readonly query: LoadQuery;
  readonly result: QueryResult;
}

/**
 * Every row of a query, up to `most` across its date ranges, for code that needs them all. A result
 * with more is marked truncated.
 */
export async function everyRow(input: Query, context: Context, most: number): Promise<RangeRows[]> {
  return everyRange(await withCalendarSwitch(input, context), context, { most });
}

async function everyRange(
  query: Query,
  context: Context,
  { most, ...counted }: { readonly most: number; readonly total?: boolean },
): Promise<RangeRows[]> {
  const options = { ...counted, budget: { remaining: most } };
  const read = async (range?: DateRange): Promise<RangeRows> => {
    const each = withoutCompare(query, context, range);
    const result = await loadForSql(context.cube, requestFor(context, each), options);
    return {
      range: range ?? query.timeDimensions?.find((time) => time.dateRange !== undefined)?.dateRange,
      ...(range === undefined ? {} : { label: rangeName(range) }),
      query: each,
      result,
    };
  };
  return hasCompare(query) ? Promise.all(checkedRanges(query).map(read)) : [await read()];
}

/** Every range's rows as one table, in the order asked, each naming its range when there are several. */
function stacked(ranges: readonly RangeRows[]): QueryResult {
  const [first] = ranges;
  return {
    columns:
      first?.label === undefined ? (first?.result.columns ?? []) : rangeColumns(first.result),
    rows: ranges.flatMap(({ label, result: { rows } }) =>
      label === undefined ? rows : rows.map((row) => ({ [RANGE_COLUMN]: label, ...row })),
    ),
    truncated: ranges.some(({ result }) => result.truncated),
    ...combinedTotal(ranges.map(({ result }) => result.total)),
  };
}

function callerOf({ person, signal }: Context): SqlCaller {
  return { owner: person.email, signal };
}

export type Query = Omit<QueryInput, "sql" | "total">;

/** The column that says each row's range when a query compares date ranges. */
export const RANGE_COLUMN = "compareDateRange";

function hasCompare(query: Query): boolean {
  return (query.timeDimensions ?? []).some((time) => time.compareDateRange !== undefined);
}

const SHORT_PERIODS: Readonly<Record<string, string>> = {
  wtd: "this week",
  mtd: "this month",
  qtd: "this quarter",
  ytd: "this year",
};

/** Resolves a relative dateRange string against context.now() when a simulated clock is active. */
function resolveSimRange(range: DateRange | undefined, context: Context): DateRange | undefined {
  if (context.simulatedClock !== true || typeof range !== "string") {
    return range;
  }
  const phrase = SHORT_PERIODS[range.trim().toLowerCase()] ?? range;
  const parsed = parseFixedDateRange(phrase);
  if (parsed === undefined) {
    return range;
  }
  const resolved = resolveDates(
    parsed,
    todayIn(context.timezone, context.now()),
    context.weekStart,
  );
  if (resolved.match !== "in" || resolved.spans.length !== 1) {
    return range;
  }
  const [span] = resolved.spans;
  if (span === undefined || span.start === null || span.end === null) {
    return range;
  }
  const { first, last } = periodOf(span);
  return [first, last];
}

/** The query as Cube takes it, with each time dimension's range set by the caller. */
function withoutCompare(query: Query, context: Context, range?: DateRange): LoadQuery {
  const { timeDimensions, ...rest } = query;
  if (timeDimensions === undefined) {
    return rest;
  }
  return {
    ...rest,
    timeDimensions: timeDimensions.map(({ compareDateRange, ...time }) => {
      const selected =
        compareDateRange === undefined || range === undefined ? time.dateRange : range;
      const dateRange = resolveSimRange(selected, context);
      return dateRange === undefined ? time : { ...time, dateRange };
    }),
  };
}

interface RangeRequest {
  readonly label: string;
  readonly request: LoadRequest;
}

interface LoadedRange {
  readonly label: string;
  readonly result: QueryResult;
}

export function rangeColumns(
  input: Pick<QueryResult, "columns"> | undefined,
): QueryResult["columns"] {
  return [{ name: RANGE_COLUMN, title: "Date range", type: "string" }, ...(input?.columns ?? [])];
}

function combinedTotal(totals: readonly (number | undefined)[]): { total?: number } {
  return totals.every((each) => each !== undefined)
    ? { total: totals.reduce((sum, each) => sum + each, 0) }
    : {};
}

/** A plain comparison keeps the first page across the ranges, in the order requested. */
async function compared(
  ranges: readonly RangeRequest[],
  context: Context,
  counted: { total?: boolean },
): Promise<QueryResult> {
  const load = async ({ label, request }: RangeRequest) => ({
    label,
    result: await loadQuery(context.cube, request, counted),
  });
  const [first, ...rest] = ranges;
  const results =
    context.surface.name === "chat" && first !== undefined
      ? [await load(first), ...(await Promise.all(rest.map(load)))]
      : await Promise.all(ranges.map(load));
  const rows: QueryResult["rows"] = [];
  for (const { label, result } of results) {
    for (const row of result.rows) {
      if (rows.length === ROW_LIMIT) {
        break;
      }
      rows.push({ [RANGE_COLUMN]: label, ...row });
    }
  }
  return {
    columns: rangeColumns(results[0]?.result),
    rows,
    truncated:
      results.some(({ result }) => result.truncated) ||
      results.reduce((sum, { result }) => sum + result.rows.length, 0) > ROW_LIMIT,
    ...combinedTotal(results.map(({ result }) => result.total)),
  };
}

/** These rows belong to this read. DuckDB takes the order from columns, not object keys. */
function labelled(label: string, page: SqlPage): SqlPage {
  if (!Array.isArray(page.rows)) {
    const { length } = page.rows;
    const fields = new Map(page.rows.fields);
    fields.set(
      RANGE_COLUMN,
      Array.from({ length }, () => label),
    );
    return { ...page, columns: rangeColumns(page), rows: { length, fields } };
  }
  for (const row of page.rows) {
    row[RANGE_COLUMN] = label;
  }
  return { ...page, columns: rangeColumns(page) };
}

async function* inOrder(
  first: QueryResult | PagedQuery,
  label: string,
  others: Promise<LoadedRange[]>,
): AsyncGenerator<SqlPage> {
  for await (const page of "pages" in first ? first.pages : [first]) {
    yield labelled(label, page);
  }
  for (const next of await others) {
    yield labelled(next.label, next.result);
  }
}

/**
 * Chat validates the first Cube read before starting more. Other callers start every range
 * together. Stream the first into DuckDB while the rest load, then append them in order.
 */
async function comparedSql(
  ranges: readonly RangeRequest[],
  context: Context,
  sql: string,
  counted: { total?: boolean },
): Promise<QueryResult> {
  const [first, ...rest] = ranges;
  if (first === undefined) {
    throw new CommandError("invalid_input", "Give date ranges to compare.");
  }
  const { cube } = context;
  const stop = new AbortController();
  const signal =
    context.signal === undefined ? stop.signal : AbortSignal.any([context.signal, stop.signal]);
  const options = { ...counted, budget: { remaining: SQL_ROW_LIMIT } };
  const opened = openForSql(cube, { ...first.request, signal }, options);
  if (context.surface.name === "chat") {
    await opened;
  }
  const others = Promise.all(
    rest.map(async ({ label, request }) => ({
      label,
      result: await loadForSql(cube, { ...request, signal }, options),
    })),
  );
  const select = async () => {
    const input = await opened;
    const columns = rangeColumns(input);
    const pages = inOrder(input, first.label, others);
    const caller = callerOf({ ...context, signal });
    // Only a large first range is worth streaming. Others wait for their rows without a database.
    const rows = "pages" in input ? { columns, pages } : await collected(pages, columns);
    const result = await runSql(rows, sql, caller);
    return { result, total: input.total };
  };
  try {
    // Watch both from the start so an error in a later range stops an unfinished first one.
    const [{ result, total }, later] = await Promise.all([select(), others]);
    return { ...result, ...combinedTotal([total, ...later.map(({ result: read }) => read.total)]) };
  } finally {
    stop.abort();
  }
}

function checkedRanges(query: Query): DateRange[] {
  const compares = (query.timeDimensions ?? []).filter(
    (time) => time.compareDateRange !== undefined,
  );
  const [time] = compares;
  if (compares.length > 1) {
    throw new CommandError("invalid_input", "Only one time dimension can have compareDateRange.");
  }
  if (time?.dateRange !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${time.dimension} has both dateRange and compareDateRange. Give one.`,
    );
  }
  return time?.compareDateRange ?? [];
}

/** Such as "last month", or "2026-01-01 to 2026-01-31". */
function rangeName(range: DateRange): string {
  return typeof range === "string" ? range : `${range[0]} to ${range[1]}`;
}

function totalOf(result: Pick<QueryResult, "total">): { total?: number } {
  return result.total === undefined ? {} : { total: result.total };
}
