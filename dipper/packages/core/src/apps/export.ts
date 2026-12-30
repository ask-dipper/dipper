// A dataset's CSV, written a page at a time, so a download of a million rows never sits in memory
// whole. Every period opens before the first line, so a download with too many rows fails before
// any of it is sent.
import type { Context } from "../command.ts";
import type { Loaded } from "../cube/client.ts";
import { readHeader } from "../cube/native-reader.ts";
import { ROW_LIMIT, SQL_ROW_LIMIT } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { downloadLimits, startDownload, type OpenedQuery } from "../cube/download.ts";
import { acceptedIn, overLimit } from "../past-limit.ts";
import { csvChunks, csvHeader, type Period } from "./csv.ts";
import { mayFillBuckets } from "./buckets.ts";
import { csvReader, fullPageHeader, type CsvPage } from "./native-csv.ts";
import type { ResolvedValue } from "./query.ts";
import { type DatasetResult, isDerived, isPython, type CubeDataset } from "@dipper/contracts";
import { asRead, loadRequest, planDataset, runDataset, type DatasetRequest } from "./run.ts";
import { findDataset } from "./run-find.ts";

interface Opened extends Omit<OpenedQuery<CsvPage>, "first"> {
  readonly period: Period;
  readonly inputs: Readonly<Record<string, ResolvedValue>>;
  /** Held until this period starts, so every period is checked before sending any CSV. */
  first: OpenedQuery<CsvPage>["first"] | undefined;
}

/**
 * Opens a dataset's download: every row its query produces, up to 1,000,000 across its periods
 * unless the person accepted more.
 * A derived dataset's download is the rows its SQL or function returns, which dataset.run returns too.
 * A notebook step's is the rows its last run returned.
 * With a comparison, a period column marks each row current or comparison. Throws a CommandError
 * for a failure before the first line, and the pieces throw one for a failure after it.
 */
export async function openDatasetCsv(
  context: Context,
  request: DatasetRequest,
): Promise<AsyncIterable<string>> {
  const dataset = findDataset(request.app, request.dataset);
  if (isDerived(dataset) || request.app.analysis === true) {
    const everyRow = acceptedIn(context);
    // Only SQL can return more rows than a page takes. A function and a notebook step hold no more.
    const more = isDerived(dataset) && !isPython(dataset) && request.app.analysis !== true;
    return derivedCsv(request.dataset, await runDataset(context, { ...request, everyRow }), {
      most: everyRow && more ? SQL_ROW_LIMIT : ROW_LIMIT,
      more: more && !everyRow,
    });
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
  const open = startDownload(downloadLimits(acceptedIn(context)));
  // A single page of time buckets can need missing dates inserted before it is written.
  const header = mayFillBuckets(dataset) ? fullPageHeader : readHeader;
  const opened = await Promise.all(
    periods.map(async ({ period, inputs }) => ({
      period,
      inputs,
      ...(await open(
        context.cube,
        loadRequest(context, dataset, inputs),
        (columns) => csvReader(columns, period),
        header,
      )),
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
  for (const [index, source] of opened.entries()) {
    const { period, inputs } = source;
    // Filling the buckets Cube leaves out needs every row, so only a period of one page fills.
    // Filling stops at 50,000 rows, a page, so a longer period would keep Cube's rows anyway.
    const read = ({ columns, rows }: Loaded, fill: boolean) =>
      asRead(context, { dataset, inputs }, { columns, rows, truncated: false }, fill);
    if (source.first === undefined) {
      throw new Error("The first page of this download was already written.");
    }
    if (!("chunks" in source.first)) {
      source.first = read(source.first, source.complete);
    }
    if (index === 0) {
      yield csvHeader(source.first.columns, period !== undefined);
    }
    if ("chunks" in source.first) {
      yield* source.first.chunks;
    } else {
      yield* csvChunks(source.first.columns, source.first.rows, period);
    }
    // Don't pin another 50,000 rows for the rest of a long download.
    source.first = undefined;
    for await (const page of source.rest) {
      if ("chunks" in page) {
        yield* page.chunks;
      } else {
        const later = read(page, false);
        yield* csvChunks(later.columns, later.rows, period);
      }
    }
  }
}

/**
 * A derived dataset's CSV: the rows it returned, and the comparison's after them. Refuses a
 * result past the row limit, since the file couldn't say that rows are missing.
 */
function derivedCsv(
  name: string,
  result: DatasetResult,
  { most, more }: { readonly most: number; readonly more: boolean },
): AsyncIterable<string> {
  const { columns, current, comparison } = result;
  if (current.truncated || comparison?.truncated === true) {
    const limit = most.toLocaleString("en-US");
    const message = `Dataset ${name} is derived and returns more than ${limit} rows, the most a derived dataset ${more ? "usually " : ""}holds, so its CSV would leave some out. Narrow it, or group it more coarsely.`;
    throw more ? overLimit(message) : new CommandError("invalid_input", message);
  }
  function* pieces(): Generator<string> {
    yield csvHeader(columns, comparison !== null);
    yield* csvChunks(columns, current.rows, comparison === null ? undefined : "current");
    if (comparison !== null) {
      yield* csvChunks(columns, comparison.rows, "comparison");
    }
  }
  // The rows are worked out. Format each piece only when the download asks for it.
  return {
    [Symbol.asyncIterator]() {
      const each = pieces();
      return { next: async () => Promise.resolve(each.next()) };
    },
  };
}
