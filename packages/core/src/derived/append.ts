// DuckDB writes a vector of numbers or booleans in one native call. Text still crosses
// the boundary once per string, so short and text-heavy inputs use the row appender.
import { DuckDBDataChunk, DuckDBVector, type DuckDBAppender } from "@duckdb/node-api";
import { setImmediate as yieldToServer } from "node:timers/promises";
import type { QueryResult } from "../cube/schema.ts";
import type { Flat } from "./columns.ts";

type Rows = QueryResult["rows"];
interface Field {
  readonly name: string;
  readonly type: "number" | "boolean" | "string";
}
const SIZE = DuckDBVector.standardSize();

function field({ column: { name, type } }: Flat): Field {
  return { name, type: type === "time" || type === "geo" ? "string" : type };
}

/** Write only exact matches to a vector. A text boolean like "false" must go through
 * DuckDB's casts, since a JavaScript boolean vector would write it as true. */
function fill(
  chunk: DuckDBDataChunk,
  fields: readonly Field[],
  rows: Rows,
  start: number,
): boolean {
  const count = chunk.rowCount;
  for (const [column, { name, type }] of fields.entries()) {
    const vector = chunk.getColumnVector(column);
    for (let i = 0; i < count; i += 1) {
      const value = rows[start + i]?.[name] ?? null;
      if (value !== null && typeof value !== type) {
        return false;
      }
      vector.setItem(i, value);
    }
    vector.flush();
  }
  return true;
}

/** Bound synchronous work even when a derived dataset already has all its rows in memory. */
export async function appendRows(
  appender: DuckDBAppender,
  columns: readonly Flat[],
  rows: Rows,
): Promise<void> {
  const fields = columns.map(field);
  const strings = fields.filter(({ type }) => type === "string").length;
  const chunk =
    rows.length >= SIZE && strings * 2 < fields.length
      ? DuckDBDataChunk.create(fields.map((_, index) => appender.columnType(index)))
      : undefined;
  // The row appender buffers partial vectors, even across pages. DuckDB would
  // insert an explicit chunk ahead of them, so flush when switching to chunks.
  let buffered = true;
  for (let start = 0; start < rows.length; start += SIZE) {
    if (start > 0 && start % (SIZE * 4) === 0) {
      await yieldToServer();
    }
    const end = Math.min(rows.length, start + SIZE);
    if (chunk !== undefined) {
      chunk.reset();
      chunk.rowCount = end - start;
      if (fill(chunk, fields, rows, start)) {
        if (buffered) {
          appender.flushSync();
          buffered = false;
        }
        appender.appendDataChunk(chunk);
        continue;
      }
    }
    appendOneByOne(appender, fields, rows, start, end);
    buffered = true;
  }
}

function appendOneByOne(
  appender: DuckDBAppender,
  fields: readonly Field[],
  rows: Rows,
  start: number,
  end: number,
): void {
  for (let i = start; i < end; i += 1) {
    const row = rows[i];
    for (const { name } of fields) {
      append(appender, row?.[name] ?? null);
    }
    appender.endRow();
  }
}

function append(appender: DuckDBAppender, value: string | number | boolean | null): void {
  if (value === null) {
    appender.appendNull();
  } else if (typeof value === "number") {
    appender.appendDouble(value);
  } else if (typeof value === "boolean") {
    appender.appendBoolean(value);
  } else {
    appender.appendVarchar(value);
  }
}
