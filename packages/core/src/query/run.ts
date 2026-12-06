// The query engine behind query.run (concept/commands.md): Cube's query format, with
// compareDateRange, ungrouped, total, and a SELECT over the rows Cube returns.
import type { Context } from "../command.ts";
import { runSql } from "../derived/run-sql.ts";
import { CommandError } from "../errors.ts";
import { loadForSql } from "../cube/all-rows.ts";
import { loadQuery, membersOf, type CubeConnection, type LoadRequest } from "../cube/client.ts";
import { coverageOf } from "./coverage.ts";
import { requestFor } from "../cube/request.ts";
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
): Promise<{ readonly result: QueryResult; readonly asOf: string | null }> {
  const { sql: _sql, total: _total, ...query } = input;
  const asOf = await coverageOf(context, membersOf(query));
  return { result: await queryRows(input, context), asOf };
}

/**
 * The query's rows alone, for a caller that already read the coverage of what it reads, as the
 * alert scheduler does. Read the coverage before the rows, so the rows are at least as complete.
 */
export async function queryRows(input: QueryInput, context: Context): Promise<QueryResult> {
  const { sql, total, ...query } = input;
  // SQL reads every row, and a result alone only as many as a page or an AI model receives.
  const read: Read = {
    load: sql === undefined ? loadQuery : loadForSql,
    limit: sql === undefined ? ROW_LIMIT : SQL_ROW_LIMIT,
    counted: total === true ? { total } : {},
  };
  const loaded = await (hasCompare(query)
    ? compared(query, context, read)
    : read.load(context.cube, requestFor(context, withoutCompare(query)), read.counted));
  return sql === undefined ? loaded : { ...(await runSql(loaded, sql)), ...totalOf(loaded) };
}

type Query = Omit<QueryInput, "sql" | "total">;

/** How a query's rows are read: by which loader, and how many at most. */
interface Read {
  readonly load: (
    cube: CubeConnection,
    request: LoadRequest,
    counted: { readonly total?: boolean },
  ) => Promise<QueryResult>;
  readonly limit: number;
  readonly counted: { readonly total?: boolean };
}

/** The column that says each row's range when a query compares date ranges. */
const RANGE_COLUMN = "compareDateRange";

function hasCompare(query: Query): boolean {
  return (query.timeDimensions ?? []).some((time) => time.compareDateRange !== undefined);
}

/** The query as Cube takes it, with each time dimension's range set by the caller. */
function withoutCompare(query: Query, range?: DateRange): LoadQuery {
  const { timeDimensions, ...rest } = query;
  if (timeDimensions === undefined) {
    return rest;
  }
  return {
    ...rest,
    timeDimensions: timeDimensions.map(({ compareDateRange, ...time }) =>
      compareDateRange === undefined || range === undefined ? time : { ...time, dateRange: range },
    ),
  };
}

/**
 * Runs the query once per range, as Cube's compareDateRange does, and stacks the results into one
 * table whose first column names each row's range.
 */
async function compared(
  query: Query,
  context: Context,
  { load, limit, counted }: Read,
): Promise<QueryResult> {
  // At once, as an app's dataset reads its comparison period.
  const results = await Promise.all(
    checkedRanges(query).map(async (range) => {
      const request = requestFor(context, withoutCompare(query, range));
      return { range, result: await load(context.cube, request, counted) };
    }),
  );
  const [first] = results;
  const rows = results.flatMap(({ range, result }) =>
    result.rows.map((row) => ({ [RANGE_COLUMN]: rangeName(range), ...row })),
  );
  const totals = results.map(({ result }) => result.total);
  return {
    columns: [
      { name: RANGE_COLUMN, title: "Date range", type: "string" },
      ...(first?.result.columns ?? []),
    ],
    rows: rows.slice(0, limit),
    truncated: rows.length > limit || results.some(({ result }) => result.truncated),
    ...(totals.every((each) => each !== undefined)
      ? { total: totals.reduce((sum, each) => sum + each, 0) }
      : {}),
  };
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

function totalOf(result: QueryResult): { total?: number } {
  return result.total === undefined ? {} : { total: result.total };
}
