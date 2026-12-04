// Reads what the SQL returned into a result, a chunk at a time, so that a result too large to
// hold is refused before it is all read.
import type { DuckDBResult } from "@duckdb/node-api";
import { CommandError } from "../errors.ts";
import { ROW_LIMIT, type Column, type QueryResult } from "../cube/schema.ts";
import type { Flat } from "./columns.ts";
import { cell, outputColumn } from "./output.ts";

/** The most text a result holds, in characters. The row limit alone doesn't bound long cells. */
const TEXT_LIMIT = 20_000_000;

type Row = QueryResult["rows"][number];

/** At most ROW_LIMIT rows of the result, and whether it left any out. */
export async function readResult(
  result: DuckDBResult,
  tables: readonly (readonly Flat[])[],
): Promise<QueryResult> {
  const columns = outputColumns(result, tables);
  const rows: Row[] = [];
  let text = 0;
  for await (const chunk of result.yieldRowsJson()) {
    for (const values of chunk) {
      if (rows.length === ROW_LIMIT) {
        return { columns, rows, truncated: true };
      }
      const row = Object.fromEntries(
        columns.map((column, index) => [column.name, cell(values[index], column)]),
      );
      text += textIn(row);
      if (text > TEXT_LIMIT) {
        throw new CommandError(
          "invalid_input",
          "The SQL returns more than 20 million characters of text. Select fewer rows or columns, or shorter text.",
        );
      }
      rows.push(row);
    }
  }
  return { columns, rows, truncated: false };
}

/** A row holds one value under a name, so two columns can't share one. */
function outputColumns(result: DuckDBResult, tables: readonly (readonly Flat[])[]): Column[] {
  const types = result.columnTypes();
  const columns = result
    .columnNames()
    .map((name, index) => outputColumn(name, types[index], tables));
  const seen = new Set<string>();
  for (const { name } of columns) {
    if (seen.has(name)) {
      throw new CommandError(
        "invalid_input",
        `The SQL returns two columns named ${name}. Rename one with AS.`,
      );
    }
    seen.add(name);
  }
  return columns;
}

function textIn(row: Row): number {
  return Object.values(row).reduce<number>(
    (sum, value) => sum + (typeof value === "string" ? value.length : 0),
    0,
  );
}
