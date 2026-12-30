import {
  type Column,
  type QueryResult,
  type WarehouseSource,
  SHEET_COLUMNS,
  SHEET_ROWS,
  MAX_WORKBOOK_CELLS,
} from "@dipper/contracts";
import { invalidInput, CommandError } from "../../../errors.ts";

type RecordRow = QueryResult["rows"][number];
type Datum = RecordRow[string];
interface Heading {
  readonly key: string;
  readonly title: string;
}
interface Row {
  readonly key: string;
  readonly values: Datum[];
  readonly formats: (string | undefined)[];
}

export interface Table {
  readonly columns: Heading[];
  readonly rows: Row[];
  readonly truncated: boolean;
  /** What to say of the rows that didn't fit the tab. Rows past the source's own limit weren't asked for. */
  readonly cut?: string;
}

function cell(row: RecordRow, column: Column): Datum {
  const value = row[column.name];
  if (value === undefined) {
    throw new CommandError(
      "upstream",
      `Missing ${column.name} in the warehouse result. Check the source.`,
    );
  }
  if (typeof value === "string" && value.length > 8192) {
    throw invalidInput(
      "A warehouse value is longer than 8,192 characters. Choose a shorter dimension.",
    );
  }
  return value;
}

function heading(column: Column) {
  return { key: column.name, title: column.shortTitle ?? column.title };
}
function format(column: Column) {
  if (column.format === "currency") {
    return '"$"#,##0.00';
  }
  if (column.format === "percent") {
    return "0.0%";
  }
  return undefined;
}

interface Fields {
  dimensions: Column[];
  measures: Column[];
  time: Column | undefined;
}

function fields(source: WarehouseSource, result: QueryResult): Fields {
  const selected = new Map(result.columns.map((c) => [c.name, c]));
  function find(name: string) {
    const column = selected.get(name);
    if (!column) {
      throw new CommandError(
        "upstream",
        `The warehouse did not return ${name}. Review the source and preview it again.`,
      );
    }
    return column;
  }
  const { measures = [], dimensions = [], timeDimension } = source.dataset;
  const time = timeDimension?.granularity
    ? find(`${timeDimension.dimension}.${timeDimension.granularity}`)
    : undefined;
  return { dimensions: dimensions.map(find), measures: measures.map(find), time };
}

function flat({ dimensions, measures, time }: Fields, data: RecordRow[]) {
  const groups = time ? [...dimensions, time] : dimensions;
  const columns = [...groups, ...measures];
  const rows = data.map((row) => {
    const values = columns.map((c) => cell(row, c));
    return {
      key: JSON.stringify(values.slice(0, groups.length)),
      values,
      formats: columns.map(format),
    };
  });
  return { columns: columns.map(heading), rows };
}

function monthOf(row: RecordRow, time: Column) {
  const value = cell(row, time);
  if (typeof value !== "string" || !/^\d{4}-(?:0[1-9]|1[0-2])(?:-|$)/u.test(value)) {
    throw invalidInput(
      "This monthly pivot has a missing or invalid date. Filter out empty dates or use a flat table.",
    );
  }
  return value.slice(0, 7);
}
interface Group {
  values: Datum[];
  months: Map<string, RecordRow>;
}

function groupMonths(data: RecordRow[], time: Column, dimensions: Column[]) {
  const periods = new Set<string>();
  const groups = new Map<string, Group>();
  for (const row of data) {
    const values = dimensions.map((c) => cell(row, c));
    const key = JSON.stringify(values);
    const group = groups.get(key) ?? { values, months: new Map<string, RecordRow>() };
    const period = monthOf(row, time);
    if (group.months.has(period)) {
      throw invalidInput(
        "Multiple rows have the same dimensions and month. Add another breakdown.",
      );
    }
    group.months.set(period, row);
    groups.set(key, group);
    periods.add(period);
  }
  return { periods: [...periods].toSorted(), groups };
}

function monthly({ dimensions, measures, time }: Fields, data: RecordRow[]) {
  if (!time) {
    throw invalidInput("Choose a monthly date dimension for this pivot.");
  }
  const { periods, groups } = groupMonths(data, time, dimensions);
  const columns = [
    ...dimensions.map(heading),
    { key: "metric", title: "Metric" },
    ...periods.map((key) => ({ key, title: key })),
  ];
  if (!periods.length) {
    throw invalidInput("No months matched this request. Widen the dates or change the filters.");
  }
  checkWidth(columns.length);
  const rows: Row[] = [];
  for (const group of groups.values()) {
    for (const column of measures) {
      const amounts = periods.map((period) => {
        const row = group.months.get(period);
        return row ? cell(row, column) : null;
      });
      rows.push({
        key: JSON.stringify([...group.values, column.name]),
        values: [...group.values, heading(column).title, ...amounts],
        formats: [...dimensions.map(format), undefined, ...periods.map(() => format(column))],
      });
    }
  }
  return { columns, rows };
}

function checkWidth(width: number) {
  if (width > SHEET_COLUMNS) {
    throw invalidInput(
      "The result needs more than 52 columns. Choose fewer fields, shorten the date range or use a flat table.",
    );
  }
}

/** What to say when the tab has no room for some rows, which its formulas would otherwise miss unseen. */
function cutOf(source: WarehouseSource, result: QueryResult, found: number, limit: number) {
  const { limit: asked = Infinity } = source.dataset;
  const unread = result.truncated && asked > MAX_WORKBOOK_CELLS;
  if (found <= limit && !unread) {
    return undefined;
  }
  const count = (rows: number) => rows.toLocaleString("en-US");
  const all = `${unread ? "more than " : ""}${count(found)}`;
  return `Shows the first ${count(Math.min(found, limit))} of ${all} rows, all that fit. Formulas that read this tab miss the rest.`;
}

export function layout(source: WarehouseSource, result: QueryResult): Table {
  const selected = fields(source, result);
  const table =
    source.layout === "monthly" ? monthly(selected, result.rows) : flat(selected, result.rows);
  const { rows, columns } = table;
  checkWidth(columns.length);
  const limit = Math.min(SHEET_ROWS, Math.floor(MAX_WORKBOOK_CELLS / columns.length)) - 1;
  if (new Set(rows.map((r) => r.key)).size !== rows.length) {
    throw invalidInput(
      "Multiple rows have the same dimension values and period. Choose a more specific breakdown.",
    );
  }
  const cut = cutOf(source, result, rows.length, limit);
  return {
    columns,
    rows: rows.slice(0, limit),
    truncated: rows.length > limit || result.truncated,
    ...(cut === undefined ? {} : { cut }),
  };
}
