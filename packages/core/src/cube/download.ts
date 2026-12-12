// One download, such as a dataset's CSV: every row of each of its queries, page by page, in a
// fixed order, within the download's row and time limits. Each query's first page also asks Cube
// for the query's total, so a download with too many rows fails before any of it is sent.
import { CommandError } from "../errors.ts";
import {
  checkMembers,
  load,
  type CubeConnection,
  type LoadRequest,
  type Loaded,
  type Facts,
} from "./client.ts";
import type { DirectPage, FirstPageReader, HeaderReader, PageReader } from "./native-reader.ts";
import { memberOf } from "./personal.ts";
import { DOWNLOAD_TIME_LIMIT_MS, type Column, type CubeQuery } from "./schema.ts";

/** A download fetches this many rows a request, Cube's highest limit. */
export const PAGE_SIZE = 50_000;
/** The most rows one download may have. */
const DOWNLOAD_LIMIT = 1_000_000;

type First<T> = T & { readonly columns: Column[]; readonly total: number };

/** One query of a download: its first page, whether that page is every row, and the rest. */
export interface OpenedQuery<T = never> {
  readonly first: Loaded | First<T>;
  readonly complete: boolean;
  /** The pages after the first, fetched as they are read. Empty when the first is complete. */
  readonly rest: AsyncIterable<Loaded | T>;
}

interface Counted {
  readonly count: number;
}
type Prepare<T> = (columns: readonly Column[]) => PageReader<T> | undefined;
type OpenQuery = <T extends Counted = never>(
  cube: CubeConnection,
  request: LoadRequest,
  prepare?: Prepare<T>,
  header?: HeaderReader,
) => Promise<OpenedQuery<T>>;

interface Paging {
  readonly pageSize: number;
  /** The query's own limit, or infinity. */
  readonly end: number;
  readonly facts: Facts;
  /** Turns a failure after the time limit into the limit's message. */
  readonly timed: <T>(work: () => Promise<T>) => Promise<T>;
}

/**
 * Starts a download. Opening a query reads its first page and total, and fails once the
 * download's queries have more than maxRows in total. Every page, opened or read later, fails
 * once the download has taken longer than timeLimitMs.
 */
export function startDownload(
  maxRows = DOWNLOAD_LIMIT,
  pageSize = PAGE_SIZE,
  timeLimitMs = DOWNLOAD_TIME_LIMIT_MS,
): OpenQuery {
  const rowsLeft = { count: maxRows };
  const timeUp = AbortSignal.timeout(timeLimitMs);
  const timed = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (timeUp.aborted) {
        const message = `The download took longer than ${duration(timeLimitMs)}. Narrow the filters and try again.`;
        throw new CommandError("upstream", message, { cause: error });
      }
      throw error;
    }
  };
  return async (cube, request, prepare, header) => {
    const signal = AbortSignal.any([timeUp, ...(request.signal ? [request.signal] : [])]);
    const end = request.query.limit ?? Number.POSITIVE_INFINITY;
    return timed(async () => {
      const { fixed, facts } = await checkedPaging(cube, { ...request, signal });
      const limit = Math.min(pageSize, end);
      const directFirst = firstReader(prepare, header);
      const first = await load(cube, fixed, facts, { limit, offset: 0, total: true }, directFirst);
      const count = "count" in first ? first.count : first.rows.length;
      const complete = count < limit || count >= end;
      rowsLeft.count -= complete ? count : Math.min(totalOf(first), end);
      if (rowsLeft.count < 0) {
        const most = maxRows.toLocaleString("en-US");
        const message = `The download has more than ${most} rows. Narrow the filters and try again.`;
        throw new CommandError("invalid_input", message);
      }
      const paging = { pageSize, end, facts, timed };
      const { columns } = first;
      const read = complete ? undefined : prepare?.(columns);
      const direct = read === undefined ? undefined : { columns, read };
      return {
        first,
        complete,
        rest: pagesAfter(cube, fixed, paging, complete ? end : limit, direct),
      };
    });
  };
}

function firstReader<T>(
  prepare: Prepare<T> | undefined,
  header: HeaderReader | undefined,
): FirstPageReader<First<T>> | undefined {
  if (prepare === undefined || header === undefined) {
    return undefined;
  }
  return {
    header,
    prepare(columns, total) {
      if (total === undefined) {
        return undefined;
      }
      const read = prepare(columns);
      if (read === undefined) {
        return undefined;
      }
      return async (bytes) => {
        const result = await read(bytes);
        return result === undefined
          ? undefined
          : {
              annotation: result.annotation,
              page: { ...result.page, columns, total },
            };
      };
    },
  };
}

function totalOf(first: Pick<Loaded, "total">): number {
  if (first.total === undefined) {
    throw new CommandError("upstream", "Cube didn't say how many rows the download has.");
  }
  return first.total;
}

/** The pages from offset on, until a short page or the query's own limit. */
async function* pagesAfter<T extends Counted>(
  cube: CubeConnection,
  request: LoadRequest,
  paging: Paging,
  offset: number,
  direct: DirectPage<T> | undefined,
): AsyncGenerator<Loaded | T> {
  let next = offset;
  while (next < paging.end) {
    const limit = Math.min(paging.pageSize, paging.end - next);
    const page = await paging.timed(async () =>
      load(cube, request, paging.facts, { limit, offset: next }, direct),
    );
    yield page;
    if (("count" in page ? page.count : page.rows.length) < limit) {
      return;
    }
    next += limit;
  }
}

/** Such as 5 minutes, or 0.1 seconds for a test's short limit. */
function duration(ms: number): string {
  return ms % 60_000 === 0 ? `${String(ms / 60_000)} minutes` : `${String(ms / 1000)} seconds`;
}

/**
 * The query's own order, then every dimension and time bucket ascending, so each row has one
 * place and no row repeats or goes missing between pages.
 */
function withFixedOrder(query: CubeQuery): CubeQuery {
  const order = query.order ?? [];
  const named = new Set(order.map(([member]) => member));
  const grouped = [
    ...(query.dimensions ?? []),
    ...(query.timeDimensions ?? []).flatMap((time) =>
      time.granularity === undefined ? [] : [time.dimension],
    ),
  ].filter((member) => !named.has(member));
  const fixed = [...order, ...grouped.map((member): [string, "asc"] => [member, "asc"])];
  return fixed.length === 0 ? query : { ...query, order: fixed };
}

/** Checks the caller's query before adding the internal ordering that paging needs. */
export async function checkedPaging(
  cube: CubeConnection,
  request: LoadRequest,
): Promise<{ readonly fixed: LoadRequest; readonly facts: Facts }> {
  const facts = await checkMembers(cube, request);
  const query = withFixedOrder(request.query);
  if (query.order?.some(([member]) => facts.personal.has(memberOf(member))) === true) {
    throw new CommandError(
      "restricted",
      "Rows grouped by personal data can't be downloaded or paged for SQL without the pii scope.",
    );
  }
  return { fixed: { ...request, query }, facts };
}
