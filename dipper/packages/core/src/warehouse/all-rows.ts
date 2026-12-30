// Every row of a developer's query of the warehouse, for a file
// (concept/data-stack.md#querying-the-warehouse): a page at a time, as a dataset's download is.
// Each page runs the query again, so the rows could change, or tie and swap places, between two.
// Every page therefore carries a fingerprint of the whole numbered result, and one that differs
// from the first page's stops the download before a file is left with rows repeated or missing.
// A page past the end of a result that shrank has no rows to carry one, so the rows are counted too.
import type { Context } from "../command.ts";
import type { Loaded } from "../cube/client.ts";
import {
  DOWNLOAD_ROWS,
  PAGE_SIZE,
  startDownload,
  type DownloadLimits,
  type OpenedQuery,
} from "../cube/download.ts";
import { modelGroups } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { openStandaloneCube } from "../model/cube-draft.ts";
import { checkedSql, unpack } from "./query.ts";
import { probeCube } from "./tables.ts";

const CUBE = "dipper_warehouse_export";
const N = `${CUBE}.dipper_n`;
const ROW = `${CUBE}.dipper_row`;
const WHOLE = `${CUBE}.dipper_whole`;

const DIMENSIONS = [
  { name: "dipper_n", sql: "dipper_n", type: "number" },
  { name: "dipper_row", sql: "dipper_row", type: "string" },
  { name: "dipper_whole", sql: "dipper_whole", type: "string" },
];

/** The most rows a file usually holds, as for a dataset's download. */
export const MOST_SAVED = DOWNLOAD_ROWS;
/** The most once whoever saves it accepted more. Each page runs the whole query again. */
export const MOST_ACCEPTED = 10_000_000;

export interface AllRows {
  /** Each page's rows. Throws a CommandError for a failure after the first. */
  readonly pages: AsyncIterable<Record<string, unknown>[]>;
  /** Removes the draft the pages are read through. */
  readonly close: () => Promise<void>;
}

/** The numbered rows, each with one hash of every number and row together. */
function fingerprinted(context: Context, numbered: string): string {
  const kind = context.warehouse?.kind ?? context.cube.warehouse ?? "duckdb";
  const all =
    kind === "snowflake"
      ? "bitxor_agg(hash(dipper_n, dipper_row)) over ()"
      : "bit_xor(hash(dipper_n, dipper_row)) over ()";
  return `select dipper_n, dipper_row, cast(${all} as varchar) as dipper_whole from (${numbered}) as dipper_numbered`;
}

async function inWarehouse<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CommandError) {
      const message = `The warehouse couldn't run the query. ${error.message}`;
      throw new CommandError(error.code, message, { cause: error });
    }
    throw error;
  }
}

const changed = (): CommandError =>
  new CommandError(
    "conflict",
    "The rows changed or came in another order while they were being saved, so there is no whole file. Sort the query by columns that give each row its own place, such as an ID, and try again.",
  );

/** A page's rows, once it is known to be of the same result as the first page. */
function rowsOf(page: Loaded, whole: unknown): Record<string, unknown>[] {
  if (page.rows.some((row) => row[WHOLE] !== whole)) {
    throw changed();
  }
  return page.rows.map((row) => unpack(row[ROW]));
}

/** Opens the query and reads its first page. Refuses one with more rows than a file holds. */
export async function openAllRows(
  context: Context,
  sql: string,
  limits: DownloadLimits,
  pageSize = PAGE_SIZE,
): Promise<AllRows> {
  const checked = fingerprinted(context, await checkedSql(context, sql, limits.maxRows));
  const { cube, close } = await openStandaloneCube(context, probeCube(CUBE, checked, DIMENSIONS));
  try {
    const groups = await modelGroups(context.repoDir);
    const request = {
      query: { dimensions: [N, ROW, WHOLE], order: [[N, "asc"]] satisfies [string, "asc"][] },
      groups,
      timezone: context.timezone,
      signal: context.signal,
      modelGroups: async () => Promise.resolve(groups),
    };
    const opened = await inWarehouse(async () => startDownload(limits, pageSize)(cube, request));
    return { pages: pagesOf(opened), close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function* pagesOf({ first, complete, rest }: OpenedQuery) {
  const whole = first.rows[0]?.[WHOLE];
  yield rowsOf(first, whole);
  let count = first.rows.length;
  for await (const page of rest) {
    count += page.rows.length;
    yield rowsOf(page, whole);
  }
  if (!complete && count !== first.total) {
    throw changed();
  }
}
