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
import { withFixedOrder } from "./fixed-order.ts";
import { memberOf } from "./personal.ts";
import { DOWNLOAD_ACCEPTED_MS, DOWNLOAD_TIME_LIMIT_MS, type Column } from "./schema.ts";
import { duration } from "../duration.ts";
import { overLimit } from "../past-limit.ts";
import { said } from "../failure-words.ts";

/** A download fetches this many rows a request, Cube's highest limit. */
export const PAGE_SIZE = 50_000;
/** The most rows one download usually may have. */
export const DOWNLOAD_ROWS = 1_000_000;

export interface DownloadLimits {
  readonly maxRows: number;
  readonly ms: number;
}
const USUAL: DownloadLimits = { maxRows: DOWNLOAD_ROWS, ms: DOWNLOAD_TIME_LIMIT_MS };

/** What a download may take, once the person accepted going past the usual limits or before. */
export const downloadLimits = (accepted: boolean): DownloadLimits =>
  accepted ? { maxRows: Number.POSITIVE_INFINITY, ms: DOWNLOAD_ACCEPTED_MS } : USUAL;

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
 * once the download has taken longer than its time limit.
 */
export function startDownload(
  { maxRows, ms }: DownloadLimits = USUAL,
  pageSize = PAGE_SIZE,
): OpenQuery {
  const asked = { queries: 0, rows: 0 };
  const timeUp = AbortSignal.timeout(ms);
  const timed = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (timeUp.aborted) {
        const message = `The download took longer than ${duration(ms)}. Narrow the filters and try again.`;
        throw overLimit(message, { cause: error });
      }
      throw error;
    }
  };
  return async (cube, request, prepare, header) => {
    asked.queries += 1;
    const signal = AbortSignal.any([timeUp, ...(request.signal ? [request.signal] : [])]);
    const end = request.query.limit ?? Number.POSITIVE_INFINITY;
    return timed(async () => {
      const { fixed, facts } = await checkedPaging(cube, { ...request, signal });
      const limit = Math.min(pageSize, end);
      const directFirst = firstReader(prepare, header);
      const first = await load(cube, fixed, facts, { limit, offset: 0, total: true }, directFirst);
      const count = "count" in first ? first.count : first.rows.length;
      const complete = count < limit || count >= end;
      asked.rows += complete ? count : Math.min(totalOf(first), end);
      if (asked.rows > maxRows) {
        throw tooManyRows(asked, maxRows);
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

/**
 * How many rows it has, where that is known: another of its queries may still be counting, and the
 * warehouse's stops at one row too many.
 */
function tooManyRows(
  { queries, rows }: { readonly queries: number; readonly rows: number },
  most: number,
): CommandError {
  const usual = most.toLocaleString("en-US");
  const has =
    queries === 1 && rows > most + 1
      ? `${rows.toLocaleString("en-US")} rows, more than the usual ${usual}`
      : `more than the usual ${usual} rows`;
  return overLimit(`The download has ${has}. Narrow the filters and try again.`);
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
              ...result,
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

/** Checks the caller's query before adding the internal ordering that paging needs. */
export async function checkedPaging(
  cube: CubeConnection,
  request: LoadRequest,
): Promise<{ readonly fixed: LoadRequest; readonly facts: Facts }> {
  const facts = await checkMembers(cube, request);
  const query = withFixedOrder(request.query);
  if (query.order?.some(([member]) => facts.personal.has(memberOf(member))) === true) {
    throw new CommandError("restricted", said("personalRows"));
  }
  return { fixed: { ...request, query }, facts };
}
