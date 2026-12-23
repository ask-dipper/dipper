// Every row of a query, for SQL over them (concept/datasets.md#row-limits). SQL over part of the
// data gives a wrong answer, so it reads past the 10,000 rows a page or an AI model receives, a
// page at a time in a fixed order, up to 1,000,000.
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { load, loadQuery, type CubeConnection, type LoadRequest } from "./client.ts";
import { appendTo, columnReader, type SqlPage } from "./column-page.ts";
import { checkedPaging, PAGE_SIZE } from "./download.ts";
import { SQL_ROW_LIMIT, type QueryResult } from "./schema.ts";

/** The longest reading a query's rows for SQL may take, each page's wait for its turn included. */
export const SQL_READ_TIME_LIMIT_MS = 2 * 60_000;

export interface SqlRead {
  /** The most rows SQL reads. */
  readonly maxRows?: number;
  readonly pageSize?: number;
  readonly timeLimitMs?: number;
  /** Also asks Cube how many rows the query has in all. */
  readonly total?: boolean;
  /** Shared by all of one query's date ranges, including pages already handed to DuckDB. */
  readonly budget?: RowBudget;
}

/** The first read tells us the columns and optional total. The fixed-order read owns the rows. */
export interface PagedQuery {
  readonly columns: QueryResult["columns"];
  readonly total?: number;
  readonly pages: AsyncIterable<SqlPage>;
}

/** All date ranges of one SQL query count against the same limit, even when read concurrently. */
interface RowBudget {
  remaining: number;
}

function counted<T extends SqlPage>(page: T, budget: RowBudget | undefined): T | QueryResult {
  if (budget === undefined) {
    return page;
  }
  budget.remaining -= page.rows.length;
  return budget.remaining >= 0 ? page : { ...page, rows: [], truncated: true };
}

/** We look up each value by name. Cube may reorder annotations, but must give every column once. */
export function checkSqlColumns(columns: QueryResult["columns"], page: SqlPage): void {
  const received = new Map(page.columns.map((column) => [column.name, column]));
  if (
    received.size !== page.columns.length ||
    received.size !== columns.length ||
    columns.some((column) => !Value.Equal(column, received.get(column.name)))
  ) {
    throw new CommandError(
      "upstream",
      "Cube's columns changed while reading the rows for SQL. Try again.",
    );
  }
}

/** A small query is ready now. A large one can go into DuckDB one page at a time. */
export async function openForSql(
  cube: CubeConnection,
  request: LoadRequest,
  options: SqlRead = {},
): Promise<QueryResult | PagedQuery> {
  const page = await loadQuery(cube, request, options.total === true ? { total: true } : {});
  if (!page.truncated) {
    return counted(page, options.budget);
  }
  const { columns, total } = page;
  let opened = false;
  return {
    columns,
    ...(total === undefined ? {} : { total }),
    pages: {
      // Two readers of one generator would each see only part of the query.
      [Symbol.asyncIterator]() {
        if (opened) {
          throw new Error("The rows for this SQL query have already been opened.");
        }
        opened = true;
        return everyPage(cube, request, options, columns);
      },
    },
  };
}

/**
 * Runs a query in Cube with the caller's groups, and returns at most maxRows rows, marked
 * truncated when the query has more. A query within the row limit of a page is read as a page
 * reads it, in one request and in Cube's own order.
 */
export async function loadForSql(
  cube: CubeConnection,
  request: LoadRequest,
  options: SqlRead = {},
): Promise<QueryResult> {
  const input = await openForSql(cube, request, options);
  if (!("pages" in input)) {
    return input;
  }
  const all = await collected(input.pages, input.columns);
  return input.total === undefined ? all : { ...all, total: input.total };
}

/**
 * Reads a query known to have more rows than a page receives: its rows a page at a time in a
 * fixed order, until a short page, its own limit, or maxRows, marked truncated when it has more.
 */
export async function loadEveryRow(
  cube: CubeConnection,
  request: LoadRequest,
  options: SqlRead = {},
): Promise<QueryResult> {
  return collected(everyPage(cube, request, options));
}

/** App datasets and date ranges waiting their turn in DuckDB need their rows together. */
export async function collected(
  pages: AsyncIterable<SqlPage>,
  columns?: QueryResult["columns"],
): Promise<QueryResult> {
  const result: QueryResult = { columns: [], rows: [], truncated: false };
  for await (const page of pages) {
    if (columns !== undefined) {
      checkSqlColumns(columns, page);
    }
    result.columns = page.columns;
    // Pages from several date ranges may follow one that left rows out.
    result.truncated ||= page.truncated;
    appendTo(result.rows, page);
  }
  return result;
}

async function* everyPage(
  cube: CubeConnection,
  request: LoadRequest,
  options: SqlRead,
  columns?: QueryResult["columns"],
): AsyncGenerator<SqlPage> {
  const { timeLimitMs = SQL_READ_TIME_LIMIT_MS } = options;
  const timeUp = AbortSignal.timeout(timeLimitMs);
  const signal = AbortSignal.any([timeUp, ...(request.signal ? [request.signal] : [])]);
  try {
    yield* pagesUntil(cube, { ...request, signal }, options, columns);
  } catch (error) {
    if (timeUp.aborted) {
      const seconds = String(timeLimitMs / 1000);
      throw new CommandError(
        "upstream",
        `Reading the rows for the SQL took longer than ${seconds} seconds. Narrow the query, or group it more coarsely.`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** One row past the limit says whether rows are left out. Only the last page can overflow. */
async function* pagesUntil(
  cube: CubeConnection,
  request: LoadRequest,
  { maxRows = SQL_ROW_LIMIT, pageSize = PAGE_SIZE, budget }: SqlRead,
  expected: QueryResult["columns"] | undefined,
): AsyncGenerator<SqlPage> {
  const end = Math.min(request.query.limit ?? Number.POSITIVE_INFINITY, maxRows + 1);
  const { fixed, facts } = await checkedPaging(cube, request);
  let direct = columnReader(expected);
  let offset = 0;
  for (;;) {
    const limit = Math.min(pageSize, end - offset);
    const { columns, rows } = await load(cube, fixed, facts, { limit, offset }, direct);
    if (offset === 0 && expected === undefined) {
      direct = columnReader(columns);
    }
    const count = rows.length;
    const page = limited(columns, rows, maxRows - offset, budget);
    yield page;
    offset += count;
    if (page.truncated || count < limit || offset >= end) {
      return;
    }
  }
}

function limited(
  columns: SqlPage["columns"],
  rows: SqlPage["rows"],
  remaining: number,
  budget: RowBudget | undefined,
): SqlPage {
  const truncated = rows.length > remaining;
  if (truncated) {
    rows.length = remaining;
  }
  return counted({ columns, rows, truncated }, budget);
}
