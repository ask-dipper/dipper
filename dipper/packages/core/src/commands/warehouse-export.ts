// warehouse.export: a query of the warehouse as a CSV
// (concept/data-stack.md#querying-the-warehouse). warehouse.query's limits keep what an AI model
// reads small. A file is for a person or a script, so it holds more rows and their text whole.
import Type from "typebox";
import { csvChunks, csvHeader } from "../apps/csv.ts";
import { defineCommand } from "../command.ts";
import { ROW_LIMIT, type Column } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { requireCubeDrafts } from "../model/cube-draft.ts";
import { queryWarehouse } from "../warehouse/query.ts";
import { WarehouseSelect } from "./warehouse.ts";

const MOST = ROW_LIMIT.toLocaleString("en-US");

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

/** The rows under the query's own column names. */
function csvOf(found: readonly Readonly<Record<string, unknown>>[]): string {
  const names = [...new Set(found.flatMap((row) => Object.keys(row)))];
  if (names.length === 0) {
    return "";
  }
  const columns = names.map((name): Column => ({ name, title: name, type: "string" }));
  const rows = found.map((row) =>
    Object.fromEntries(names.map((name) => [name, cellOf(row[name])])),
  );
  return [csvHeader(columns, false), ...csvChunks(columns, rows, undefined)].join("");
}

export const warehouseExport = defineCommand({
  name: "warehouse.export",
  description: `Runs one SELECT in the warehouse, as warehouse.query does, and saves its rows as a CSV, up to ${MOST}, with long text whole. Developers and people with the warehouse scope only. A query with more rows is refused, never cut short. Values are as the warehouse has them, personal data included. A query with no rows gives an empty file. export.dataset saves an app's dataset.`,
  example: { sql: "SELECT sku, title FROM lake.marts.dim_products" },
  input: WarehouseSelect,
  output: Type.Object({ filename: Type.String(), csv: Type.String() }),
  effects: "read",
  role: "developer",
  orWarehouse: true,
  // A file is for a person or a script, as with export.dataset.
  mcp: false,
  agent: false,
  run: async ({ sql }, context) => {
    requireCubeDrafts(context, "Querying the warehouse");
    const { rows, truncated } = await queryWarehouse(context, sql, ROW_LIMIT, { whole: true });
    if (truncated) {
      throw new CommandError(
        "invalid_input",
        `The query has more than ${MOST} rows, so the file would leave some out. Narrow it with WHERE, and save the rest with another query.`,
      );
    }
    return { result: { filename: "warehouse-query.csv", csv: csvOf(rows) } };
  },
});
