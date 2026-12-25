// The CSV of a dbt seed (concept/data-stack.md#seeds): the text someone hands Dipper, read as
// RFC 4180 CSV, checked for a table dbt can load as given, and written back the one way Dipper
// commits it. It takes text, wherever it came from: pasted into the chat, or a file someone
// attached to a message.
import { CommandError } from "../errors.ts";
import type { TableSummary } from "./seed-change.ts";

/**
 * The most CSV text dbt.seed.draft takes pasted into its input. Small, because the text passes
 * through the AI model, both as the person pastes it and as the agent drafts it.
 */
export const PASTE_CAP = 20_000;

/**
 * The most a seed's CSV file holds, however it reaches Dipper: well below what makes a dbt project
 * slow to clone.
 */
export const SEED_FILE_CAP = 2_000_000;

/** What an attached file's ID looks like. Nothing else is read as one, so it can't name a path. */
export const FILE_ID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

/** How many rows a summary of a table shows. */
export const SEED_PREVIEW_ROWS = 10;

/** A column's name as SQL takes it with no quotes. */
const COLUMN_NAME = /^[a-z_][a-z0-9_]*$/u;

/** A table read from CSV: its header and its rows, each as many values as the header names. */
export interface Table {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** A seed's table, with its CSV as Dipper writes it. */
interface SeedTable extends Table {
  readonly text: string;
}

/** Where the reader is in the text, and the row it reads, counted from 1. */
interface Cursor {
  at: number;
  row: number;
  readonly strictQuotes: boolean;
}

/** A quoted value, from its opening quote to its closing one, with each "" read as one quote. */
function quotedValue(text: string, cursor: Cursor): string {
  let value = "";
  let from = cursor.at + 1;
  for (;;) {
    const close = text.indexOf('"', from);
    if (close === -1) {
      throw new CommandError(
        "invalid_input",
        `A quoted value in row ${String(cursor.row)} of the CSV never closes.`,
      );
    }
    value += text.slice(from, close);
    if (text[close + 1] !== '"') {
      cursor.at = close + 1;
      return value;
    }
    value += '"';
    from = close + 2;
  }
}

/** An unquoted value, up to the next comma or line break. */
function plainValue(text: string, cursor: Cursor): string {
  const plain = /[^,\r\n]*/uy;
  plain.lastIndex = cursor.at;
  const [value = ""] = plain.exec(text) ?? [];
  if (cursor.strictQuotes && value.includes('"')) {
    throw new CommandError(
      "invalid_input",
      `Unexpected quote in row ${String(cursor.row)}. Quote the whole value and double any quotes inside it.`,
    );
  }
  cursor.at += value.length;
  return value;
}

/** One row's values, leaving the cursor at the start of the next row. */
function readRow(text: string, cursor: Cursor): string[] {
  const values: string[] = [];
  for (;;) {
    values.push(text[cursor.at] === '"' ? quotedValue(text, cursor) : plainValue(text, cursor));
    const next = text[cursor.at];
    if (next === ",") {
      cursor.at += 1;
    } else if (next === undefined) {
      return values;
    } else if (next === "\n" || next === "\r") {
      cursor.at += text.startsWith("\r\n", cursor.at) ? 2 : 1;
      return values;
    } else {
      throw new CommandError(
        "invalid_input",
        `A quoted value in row ${String(cursor.row)} of the CSV has text after its closing quote. Quote the whole value.`,
      );
    }
  }
}

const isBlank = (row: readonly string[]): boolean => row.length === 1 && row[0] === "";

/**
 * Every row of RFC 4180 CSV text: values split by commas, rows by LF or CRLF, and a value in
 * double quotes may hold commas, line breaks, and quotes written twice. A byte order mark at the
 * start and blank lines at the end are skipped. Throws invalid_input for a quote that never closes.
 */
export function parseCsv(text: string, { strictQuotes = false } = {}): string[][] {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const rows: string[][] = [];
  const cursor: Cursor = { at: 0, row: 1, strictQuotes };
  while (cursor.at < source.length) {
    rows.push(readRow(source, cursor));
    cursor.row += 1;
  }
  while (rows.length > 0 && isBlank(rows.at(-1) ?? [])) {
    rows.pop();
  }
  return rows;
}

/** CSV text as a header and its rows, with none of a seed's checks. */
export function readTable(text: string): Table {
  const [header = [], ...rows] = parseCsv(text);
  return { header, rows };
}

/** Refuses a header whose names aren't plain, distinct snake_case column names. */
export function mustBeNamed(header: readonly string[]): void {
  const odd = header.filter((name) => !COLUMN_NAME.test(name) || name.length > 60);
  if (odd.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The CSV's header row names columns SQL can't take as they are: ${odd.map((name) => JSON.stringify(name)).join(", ")}. Each must be lowercase letters, digits, and underscores, starting with a letter, such as region_code.`,
    );
  }
  const twice = header.filter((name, at) => header.indexOf(name) !== at);
  if (twice.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The CSV's header row names columns more than once: ${[...new Set(twice)].join(", ")}.`,
    );
  }
}

/** Refuses a row with more or fewer values than the header names, naming the first. */
function mustBeEven(header: readonly string[], rows: readonly (readonly string[])[]): void {
  const at = rows.findIndex((row) => row.length !== header.length);
  const row = rows[at];
  if (row !== undefined) {
    throw new CommandError(
      "invalid_input",
      `Row ${String(at + 2)} has ${String(row.length)} value${row.length === 1 ? "" : "s"}, but the header names ${String(header.length)} columns. Every row needs one value for each column.`,
    );
  }
}

/**
 * The table in CSV text, header row first, once it is at most cap characters, its header names
 * plain distinct column names, and every row has a value for each column. Throws
 * invalid_input naming what is wrong.
 */
function tableOf(text: string, cap: number): Table {
  if (text.length > cap) {
    throw new CommandError(
      "invalid_input",
      `The CSV is ${text.length.toLocaleString("en-US")} characters, over ${cap.toLocaleString("en-US")} characters, the most a seed takes this way.`,
    );
  }
  const [header, ...rows] = parseCsv(text);
  if (header === undefined || header.length === 0 || (header.length === 1 && header[0] === "")) {
    throw new CommandError(
      "invalid_input",
      "The CSV has no header row. Give its column names on the first line, followed by any data rows.",
    );
  }
  mustBeNamed(header);
  mustBeEven(header, rows);
  return { header, rows };
}

/** One value as CSV writes it: quoted when it holds a comma, a quote, or a line break. */
const csvValue = (value: string): string =>
  /[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** One row as a line of CSV, without its line break. */
export const csvRow = (row: readonly string[]): string => row.map(csvValue).join(",");

/** The table as CSV with LF line endings and one line break at the end. */
function csvText({ header, rows }: Table): string {
  return [header, ...rows].map((row) => `${csvRow(row)}\n`).join("");
}

/**
 * A seed's table from its CSV text, as tableOf reads it, once its header names the columns given,
 * in their order. Throws invalid_input naming what is wrong.
 */
export function readSeedCsv(
  text: string,
  { columns, cap }: { readonly columns: readonly string[]; readonly cap: number },
): SeedTable {
  const table = tableOf(text, cap);
  if (table.header.join(",") !== columns.join(",")) {
    throw new CommandError(
      "invalid_input",
      `The CSV's header row names ${table.header.join(", ")}, but columns names ${columns.join(", ")}. Give one column for each header name, in the same order.`,
    );
  }
  return { ...table, text: csvText(table) };
}

/** The header, the first rows, ten unless told, and how many rows and columns the table has. */
export function summaryOf({ header, rows }: Table, limit = SEED_PREVIEW_ROWS): TableSummary {
  return {
    header: [...header],
    firstRows: rows.slice(0, limit).map((row) => [...row]),
    rows: rows.length,
    columns: header.length,
  };
}
