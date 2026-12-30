// warehouse.export: a query of the warehouse as a CSV
// (concept/data-stack.md#querying-the-warehouse). warehouse.query's limits keep what an AI model
// reads small. A file is for a person or a script, so it holds every row and its text whole.
import Type, { type Static } from "typebox";
import { csvChunks, csvHeader } from "../apps/csv.ts";
import { defineCommand, type Context } from "../command.ts";
import { downloadLimits } from "../cube/download.ts";
import { acceptedIn, explainedPieces, pastLimit, withPastLimit } from "../past-limit.ts";
import type { Column } from "../cube/schema.ts";
import { requireCubeDrafts } from "../model/cube-draft.ts";
import { MOST_ACCEPTED, MOST_SAVED, openAllRows } from "../warehouse/all-rows.ts";
import { openDownload, wholeCsv, type Csv, type OpenedDownload } from "./csv-download.ts";
import { WarehouseSelect } from "./warehouse.ts";

const MOST = MOST_SAVED.toLocaleString("en-US");

const ExportInput = Type.Object(
  {
    ...WarehouseSelect.properties,
    pastLimit: pastLimit(
      `${MOST} rows within 5 minutes. A file may then hold ${MOST_ACCEPTED.toLocaleString("en-US")}, and take up to an hour`,
    ),
  },
  { additionalProperties: false },
);

type Cell = string | number | boolean | null;

/** A value as the warehouse has it, and a list or record as its JSON. */
function cellOf(value: unknown): Cell {
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? value
    : JSON.stringify(value);
}

/** The rows under the query's own column names. Every row of a query has the same ones. */
async function* csvPieces(
  pages: AsyncIterable<readonly Readonly<Record<string, unknown>>[]>,
): AsyncGenerator<string> {
  let columns: Column[] | undefined;
  for await (const page of pages) {
    const [row] = page;
    if (row === undefined) {
      return;
    }
    if (columns === undefined) {
      columns = Object.keys(row).map((name) => ({
        name,
        title: name,
        shortTitle: name,
        type: "string",
      }));
      yield csvHeader(columns, false);
    }
    const cells = page.map((each) =>
      Object.fromEntries(Object.entries(each).map(([name, value]) => [name, cellOf(value)])),
    );
    yield* csvChunks(columns, cells, undefined);
  }
}

async function openCsv(input: Static<typeof ExportInput>, asked: Context): Promise<Csv> {
  requireCubeDrafts(asked, "Querying the warehouse");
  return withPastLimit(asked, input.pastLimit, async (context) => {
    const accepted = acceptedIn(context);
    const { pages, close } = await openAllRows(context, input.sql, {
      maxRows: accepted ? MOST_ACCEPTED : MOST_SAVED,
      ms: downloadLimits(accepted).ms,
    });
    const pieces = explainedPieces(context, csvPieces(pages));
    return { filename: "warehouse-query.csv", pieces, asOf: null, close };
  });
}

const EXPORT = {
  name: "warehouse.export",
  description: `Runs one SELECT in the warehouse, as warehouse.query does, and saves every row as a CSV, up to ${MOST} unless pastLimit is true, with long text whole. Developers and people with the warehouse scope only. A query with more rows is refused, never cut short, and so is one whose rows change while they are saved. Values are as the warehouse has them, personal data included. A query with no rows gives an empty file. export.dataset saves an app's dataset.`,
  input: ExportInput,
  effects: "read",
  role: "developer",
  orWarehouse: true,
} as const;

export const warehouseExport = defineCommand({
  ...EXPORT,
  example: { sql: "SELECT sku, title FROM lake.marts.dim_products ORDER BY sku" },
  output: Type.Object({ filename: Type.String(), csv: Type.String() }),
  // A file is for a person or a script, as with export.dataset.
  mcp: false,
  agent: false,
  run: async (input, context) => {
    const csv = await openCsv(input, context);
    return { result: { filename: csv.filename, csv: await wholeCsv(csv) } };
  },
});

/** warehouse.export's CSV in pieces. registry.ts's downloadWarehouse runs it. */
export async function openWarehouseDownload(
  input: unknown,
  context: Context,
  delivery?: "response",
): Promise<OpenedDownload> {
  return openDownload(EXPORT, { input, context, delivery }, openCsv);
}
