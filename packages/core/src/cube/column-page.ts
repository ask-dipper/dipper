// SQL can pass whole columns from the Cube reader to DuckDB. Other consumers still
// need named rows, for example to add the dates Cube left out of a dataset.
import Type from "typebox";
import { Compile } from "typebox/compile";
import type { DirectPage } from "./client.ts";
import { MIN_NATIVE_BYTES, nativeReader } from "./native-reader.ts";
import type { QueryResult } from "./schema.ts";

type Series = Float64Array | (string | null)[];
type Columns = QueryResult["columns"];

export interface ColumnBatch {
  length: number;
  readonly fields: ReadonlyMap<string, Series>;
}

export interface SqlPage {
  readonly columns: Columns;
  readonly rows: QueryResult["rows"] | ColumnBatch;
  readonly truncated: boolean;
}

const table = Compile(
  Type.Object({
    annotation: Type.String(),
    count: Type.Integer({ minimum: 0 }),
    fields: Type.Array(Type.Unknown()),
  }),
);
const text = Compile(Type.Array(Type.Union([Type.String(), Type.Null()])));

function seriesOf(number: boolean, raw: unknown): Series | undefined {
  if (number) {
    return raw instanceof Float64Array ? raw : undefined;
  }
  if (typeof raw !== "string") {
    return undefined;
  }
  const values: unknown = JSON.parse(raw);
  return text.Check(values) ? values : undefined;
}

/** Check every column and its length before handing the page to SQL. */
function batchOf(columns: Columns, count: number, raw: unknown[]): ColumnBatch | undefined {
  if (raw.length !== columns.length) {
    return undefined;
  }
  const fields = new Map<string, Series>();
  for (const [i, column] of columns.entries()) {
    const values = seriesOf(column.type === "number", raw[i]);
    if (values?.length !== count) {
      return undefined;
    }
    fields.set(column.name, values);
  }
  return { length: count, fields };
}

/** Booleans can arrive as strings that DuckDB needs to cast through its row appender. */
export function columnReader(columns: Columns | undefined): DirectPage<SqlPage> | undefined {
  if (
    columns === undefined ||
    columns.length === 0 ||
    columns.some(({ type }) => type === "boolean")
  ) {
    return undefined;
  }
  // A text column needs JS strings as well as a DuckDB write per value. Keep the
  // ordinary reader when fewer than a third of the columns can cross as doubles.
  const numeric = columns.filter(({ type }) => type === "number").length;
  if (numeric * 3 < columns.length) {
    return undefined;
  }
  const addon = nativeReader(columns);
  if (addon === undefined) {
    return undefined;
  }
  const fields = columns.map(({ name, type }) => ({
    name,
    numeric: type === "number",
    zero: false,
  }));
  return {
    columns,
    async read(bytes) {
      if (bytes.length < MIN_NATIVE_BYTES) {
        return undefined;
      }
      const result = await addon.readTable(bytes, fields);
      if (!table.Check(result)) {
        return undefined;
      }
      const rows = batchOf(columns, result.count, result.fields);
      if (rows === undefined) {
        return undefined;
      }
      const annotation: unknown = JSON.parse(result.annotation);
      return { annotation, page: { columns, rows, truncated: false } };
    },
  };
}

/** Only finite numbers are valid in Cube. Rust uses NaN for a missing number. */
export function cellAt(values: Series, i: number): string | number | null {
  const value = values[i];
  return value === undefined || Number.isNaN(value) ? null : value;
}

export function appendTo(rows: QueryResult["rows"], page: SqlPage): void {
  if (Array.isArray(page.rows)) {
    for (const row of page.rows) {
      rows.push(row);
    }
    return;
  }
  const entries = [...page.rows.fields];
  const empty = Object.fromEntries<null>(entries.map(([name]) => [name, null]));
  for (let i = 0; i < page.rows.length; i += 1) {
    const row: QueryResult["rows"][number] = { ...empty };
    for (const [name, values] of entries) {
      row[name] = cellAt(values, i);
    }
    rows.push(row);
  }
}
