// Every row of a query, for SQL over them (concept/datasets.md#row-limits). SQL over part of the
// data gives a wrong answer, so it reads past the 10,000 rows a page or an AI model receives, a
// page at a time in a fixed order, up to 1,000,000.
import { CommandError } from "../errors.ts";
import { checkMembers, load, loadQuery, type CubeConnection, type LoadRequest } from "./client.ts";
import { PAGE_SIZE, withFixedOrder } from "./download.ts";
import { SQL_ROW_LIMIT, type QueryResult } from "./schema.ts";

/** The longest reading a query's rows for SQL may take. */
const SQL_READ_TIME_LIMIT_MS = 2 * 60_000;

export interface SqlRead {
  /** The most rows SQL reads. */
  readonly maxRows?: number;
  readonly pageSize?: number;
  readonly timeLimitMs?: number;
  /** Also asks Cube how many rows the query has in all. */
  readonly total?: boolean;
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
  const { total } = options;
  const page = await loadQuery(cube, request, total === true ? { total } : {});
  return page.truncated ? { ...page, ...(await loadEveryRow(cube, request, options)) } : page;
}

/**
 * Reads a query known to have more rows than a page receives: its rows a page at a time in a
 * fixed order, until a short page, its own limit, or maxRows, marked truncated when it has more.
 */
export async function loadEveryRow(
  cube: CubeConnection,
  request: LoadRequest,
  {
    maxRows = SQL_ROW_LIMIT,
    pageSize = PAGE_SIZE,
    timeLimitMs = SQL_READ_TIME_LIMIT_MS,
  }: SqlRead = {},
): Promise<QueryResult> {
  const timeUp = AbortSignal.timeout(timeLimitMs);
  const signal = AbortSignal.any([timeUp, ...(request.signal ? [request.signal] : [])]);
  const fixed = { ...request, query: withFixedOrder(request.query), signal };
  // One row more than the most says whether rows are left out.
  const end = Math.min(request.query.limit ?? Number.POSITIVE_INFINITY, maxRows + 1);
  try {
    const { columns, rows } = await pagesUntil(cube, fixed, { end, pageSize });
    return { columns, rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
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

async function pagesUntil(
  cube: CubeConnection,
  request: LoadRequest,
  { end, pageSize }: { readonly end: number; readonly pageSize: number },
): Promise<Pick<QueryResult, "columns" | "rows">> {
  const rows: QueryResult["rows"] = [];
  const facts = await checkMembers(cube, request);
  for (;;) {
    const limit = Math.min(pageSize, end - rows.length);
    const page = await load(cube, request, facts, { limit, offset: rows.length });
    for (const row of page.rows) {
      rows.push(row);
    }
    if (page.rows.length < limit || rows.length >= end) {
      return { columns: page.columns, rows };
    }
  }
}
