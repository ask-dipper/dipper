// A dataset's CSV, written a page at a time, so a download of a million rows never sits in memory
// whole. Every period opens before the first line, so a download with too many rows fails before
// any of it is sent.
import type { Context } from "../command.ts";
import type { Loaded } from "../cube/client.ts";
import { ROW_LIMIT } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { startDownload, type OpenedQuery } from "../cube/download.ts";
import { csvHeader, csvRows, type Period } from "./csv.ts";
import type { ResolvedValue } from "./query.ts";
import type { DatasetResult } from "./result.ts";
import {
  asRead,
  findDataset,
  loadRequest,
  planDataset,
  runDataset,
  type DatasetRequest,
} from "./run.ts";
import { isDerived, type CubeDataset } from "@dipper/contracts";

interface Opened {
  readonly period: Period;
  readonly inputs: Readonly<Record<string, ResolvedValue>>;
  readonly query: OpenedQuery;
}

/**
 * Opens a dataset's download: every row its query produces, up to 1,000,000 across its periods.
 * A derived dataset's download is the rows its SQL returns, which dataset.run returns too.
 * With a comparison, a period column marks each row current or comparison. Throws a CommandError
 * for a failure before the first line, and the pieces throw one for a failure after it.
 */
export async function openDatasetCsv(
  context: Context,
  request: DatasetRequest,
): Promise<AsyncIterable<string>> {
  const dataset = findDataset(request.app, request.dataset);
  if (isDerived(dataset)) {
    return derivedCsv(request.dataset, await runDataset(context, request));
  }
  const plan = planDataset(context, request, dataset);
  const { comparison } = plan;
  const periods: { period: Period; inputs: Readonly<Record<string, ResolvedValue>> }[] =
    comparison === undefined
      ? [{ period: undefined, inputs: plan.current }]
      : [
          { period: "current", inputs: plan.current },
          { period: "comparison", inputs: comparison.inputs },
        ];
  const open = startDownload();
  const opened = await Promise.all(
    periods.map(async ({ period, inputs }) => ({
      period,
      inputs,
      query: await open(context.cube, loadRequest(context, dataset, inputs)),
    })),
  );
  return csvPieces(context, dataset, opened);
}

/** The header, then each period's rows a page at a time, read from Cube as they are written. */
async function* csvPieces(
  context: Context,
  dataset: CubeDataset,
  opened: readonly Opened[],
): AsyncGenerator<string> {
  for (const [index, { period, inputs, query }] of opened.entries()) {
    // Filling the buckets Cube leaves out needs every row, so only a period of one page fills.
    // Filling stops at 50,000 rows, a page, so a longer period would keep Cube's rows anyway.
    const read = (page: Loaded, fill: boolean) =>
      asRead(context, { dataset, inputs }, { ...pageRows(page), truncated: false }, fill);
    const first = read(query.first, query.complete);
    if (index === 0) {
      yield csvHeader(first.columns, period !== undefined);
    }
    yield csvRows(first.columns, first.rows, period);
    for await (const page of query.rest) {
      const later = read(page, false);
      yield csvRows(later.columns, later.rows, period);
    }
  }
}

function pageRows({ columns, rows }: Loaded): Pick<Loaded, "columns" | "rows"> {
  return { columns, rows };
}

/**
 * A derived dataset's CSV: the rows its SQL returned, and the comparison's after them. Refuses a
 * result past the row limit, since the file couldn't say that rows are missing.
 */
function derivedCsv(name: string, result: DatasetResult): AsyncIterable<string> {
  const { columns, current, comparison } = result;
  if (current.truncated || comparison?.truncated === true) {
    const limit = ROW_LIMIT.toLocaleString("en-US");
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} is derived and returns more than ${limit} rows, the most a derived dataset holds, so its CSV would leave some out. Narrow it, or group it more coarsely.`,
    );
  }
  const pieces = [
    csvHeader(columns, comparison !== null),
    csvRows(columns, current.rows, comparison === null ? undefined : "current"),
    ...(comparison === null ? [] : [csvRows(columns, comparison.rows, "comparison")]),
  ];
  // The rows are already in memory, so the pieces are ready as they are asked for.
  return {
    [Symbol.asyncIterator]: () => {
      const each = pieces[Symbol.iterator]();
      return { next: async () => Promise.resolve(each.next()) };
    },
  };
}
