// SQL can pass whole columns to DuckDB. Interactive queries turn columns back into named rows for
// filling buckets.
import Type from "typebox";
import { Compile } from "typebox/compile";
import {
  MIN_NATIVE_BYTES,
  nativeReader,
  readHeader,
  type DirectPage,
  type FirstPageReader,
} from "./native-reader.ts";
import type { CubeQuery, QueryResult } from "./schema.ts";

type Series = Float64Array | (string | boolean | null)[];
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
    usedRollup: Type.Boolean(),
    count: Type.Integer({ minimum: 0 }),
    fields: Type.Array(Type.Unknown()),
  }),
);
const text = Compile(Type.Array(Type.Union([Type.String(), Type.Null()])));
const booleans = Compile(Type.Array(Type.Union([Type.Boolean(), Type.String(), Type.Null()])));

const dictionary = Compile(Type.Object({ labels: Type.String(), ids: Type.Unknown() }));

// A repeated dimension arrives as one JSON dictionary and a code per row.
// A missing label declines the page, just like a cell with the wrong type.
function labelsOf(raw: unknown): Series | undefined {
  if (!dictionary.Check(raw) || !(raw.ids instanceof Uint16Array)) {
    return undefined;
  }
  const labels: unknown = JSON.parse(raw.labels);
  if (!text.Check(labels)) {
    return undefined;
  }
  const values = new Array<string | null>(raw.ids.length);
  for (let i = 0; i < values.length; i += 1) {
    const index = raw.ids[i];
    const value = index === undefined ? undefined : labels[index];
    if (value === undefined) {
      return undefined;
    }
    values[i] = value;
  }
  return values;
}

function seriesOf(type: Columns[number]["type"], raw: unknown): Series | undefined {
  if (type === "number") {
    return raw instanceof Float64Array ? raw : undefined;
  }
  if (typeof raw !== "string") {
    return labelsOf(raw);
  }
  const values: unknown = JSON.parse(raw);
  const schema = type === "boolean" ? booleans : text;
  return schema.Check(values) ? values : undefined;
}

/** Check every column and its length before handing the page to the caller. */
function batchOf(columns: Columns, count: number, raw: unknown[]): SqlPage["rows"] | undefined {
  if (raw.length !== columns.length) {
    return undefined;
  }
  const fields = new Map<string, Series>();
  let needsCast = false;
  for (const [i, column] of columns.entries()) {
    const values = seriesOf(column.type, raw[i]);
    if (values?.length !== count) {
      return undefined;
    }
    // A text "false" needs DuckDB's normal row cast. A boolean vector would
    // otherwise treat it as truthy. Keep the original values for other readers.
    if (column.type === "boolean" && values.some((value) => typeof value === "string")) {
      needsCast = true;
    }
    fields.set(column.name, values);
  }
  const batch = { length: count, fields };
  return needsCast ? unpack([], batch) : batch;
}

// Estimate with measures before inspecting the header, then count the real
// numbers and booleans. Repeated labels make up to two dimensions per measure
// worthwhile; a text-heavy page still costs more to transfer than it saves.
function worthColumns(fixed: number, total: number): boolean {
  return fixed > 0 && fixed * 3 >= total;
}

export function columnReader(columns: Columns): DirectPage<SqlPage> | undefined {
  const fixed = columns.filter(({ type }) => type === "number" || type === "boolean").length;
  if (!worthColumns(fixed, columns.length)) {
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
      return {
        annotation,
        usedRollup: result.usedRollup,
        page: { columns, rows, truncated: false },
      };
    },
  };
}

/** Only finite numbers are valid in Cube. Rust uses NaN for a missing number. */
export function cellAt(values: Series, i: number): string | number | boolean | null {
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
  unpack(rows, page.rows);
}

function unpack(rows: QueryResult["rows"], batch: ColumnBatch) {
  // Unpack the map entries once per column instead of once per cell.
  const entries = Array.from(batch.fields, ([name, values]) => ({ name, values }));
  const empty = Object.fromEntries<null>(entries.map(({ name }) => [name, null]));
  for (let i = 0; i < batch.length; i += 1) {
    const row: QueryResult["rows"][number] = { ...empty };
    for (const { name, values } of entries) {
      row[name] = cellAt(values, i);
    }
    rows.push(row);
  }
  return rows;
}

// Inspecting a reply and rebuilding named rows costs more than the ordinary
// reader on small pages. Skip even the inspection for text-heavy queries.
const MIN_QUERY_BYTES = 512 * 1024;

const first: FirstPageReader<SqlPage> = {
  async header(bytes) {
    return bytes.length < MIN_QUERY_BYTES ? undefined : readHeader(bytes);
  },
  prepare(columns) {
    return columnReader(columns)?.read;
  },
};

const interactive: FirstPageReader<Omit<QueryResult, "truncated">> = {
  header: first.header,
  prepare(columns, total) {
    const read = first.prepare(columns, total);
    if (read === undefined) {
      return undefined;
    }
    return async (bytes) => {
      const decoded = await read(bytes);
      if (decoded === undefined) {
        return undefined;
      }
      const rows: QueryResult["rows"] = [];
      appendTo(rows, decoded.page);
      const count = total === undefined ? {} : { total };
      return {
        ...decoded,
        page: { columns, rows, ...count },
      };
    };
  },
};

/** SQL collects columns into its destination. Interactive reads need named rows and the total. */
export function firstColumnReader(query: CubeQuery): typeof first | undefined {
  const measures = query.measures?.length ?? 0;
  const dimensions = (query.dimensions?.length ?? 0) + (query.timeDimensions?.length ?? 0);
  return worthColumns(measures, measures + dimensions) ? first : undefined;
}

export function queryReader(query: CubeQuery): typeof interactive | undefined {
  return firstColumnReader(query) === undefined ? undefined : interactive;
}
