// Reads what the SQL returned into a result, a chunk at a time, so that a result too large to
// hold is refused before it is all read.
import { JsonDuckDBValueConverter as toJson, type DuckDBResult } from "@duckdb/node-api";
import { CommandError } from "../errors.ts";
import { ROW_LIMIT, type Column, type QueryResult } from "../cube/schema.ts";
import { keptColumns } from "./columns.ts";
import type { LoadedTable } from "./tables.ts";
import { timeColumns } from "./time-column.ts";
import { projectedUnits } from "./units.ts";
import { cell, outputColumn } from "./output.ts";

/** The most text a result holds, in characters. The row limit alone doesn't bound long cells. */
const TEXT_LIMIT = 20_000_000;
/** The same for a file of every row, which the person accepted. */
const FILE_TEXT_LIMIT = 100_000_000;

type Row = QueryResult["rows"][number];

/** At most `most` rows of the result, and whether it left any out. */
export async function readResult(
  result: DuckDBResult,
  tables: readonly LoadedTable[],
  sql: string,
  most = ROW_LIMIT,
): Promise<QueryResult> {
  const mostText = most > ROW_LIMIT ? FILE_TEXT_LIMIT : TEXT_LIMIT;
  const columns = outputColumns(result, tables, await projectedUnits(sql, tables));
  // Define every alias once as an own property, including names like "__proto__".
  const empty = Object.fromEntries<Row[string]>(columns.map(({ name }) => [name, null]));
  const rows: Row[] = [];
  const times = timeColumns(columns);
  let text = 0;
  for await (const chunk of result) {
    // Use DuckDB's JSON conversion directly on each vector. Building a second table of
    // converted rows would also decode the unused tail of the last chunk.
    const count = chunk.rowCount;
    const wanted = Math.min(count, most - rows.length);
    const fields = columns.map((column, index) => {
      const vector = chunk.getColumnVector(index);
      const type = vector.type;
      const formatted = column.type === "time" ? times(vector, wanted) : undefined;
      const read =
        formatted ?? ((i: number) => cell(toJson(vector.getItem(i), type, toJson), column));
      return { column, read };
    });
    for (let index = 0; index < count; index += 1) {
      if (rows.length === most) {
        return { columns, rows, truncated: true };
      }
      const row = { ...empty };
      for (const { column, read } of fields) {
        const value = read(index);
        row[column.name] = value;
        if (typeof value === "string") {
          text += value.length;
        }
      }
      if (text > mostText) {
        throw new CommandError(
          "invalid_input",
          `The SQL returns more than ${String(mostText / 1_000_000)} million characters of text. Select fewer rows or columns, or shorter text.`,
        );
      }
      rows.push(row);
    }
  }
  return { columns, rows, truncated: false };
}

/** A row holds one value under a name, so two columns can't share one. */
function outputColumns(
  result: DuckDBResult,
  tables: readonly LoadedTable[],
  units: Awaited<ReturnType<typeof projectedUnits>>,
): Column[] {
  const kept = keptColumns(tables.map((table) => table.columns));
  const types = result.columnTypes();
  const columns = result.columnNames().map((name, index) => {
    const column = outputColumn(name, types[index], kept.get(name));
    const unit = units.get(index);
    return column.type === "number" && unit?.alias === name && !kept.has(name)
      ? { ...column, format: unit.format }
      : column;
  });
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
