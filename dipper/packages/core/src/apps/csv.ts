// A dataset's rows as CSV (RFC 4180), for a download from Cube or a chat answer in the browser.
import type { Column } from "../cube/schema.ts";

type Cell = string | number | boolean | null;
type Row = Readonly<Record<string, Cell>>;

/** Which side of a comparison rows are from, or undefined when there is no comparison. */
export type Period = "current" | "comparison" | undefined;

/**
 * The header row of column titles. With a comparison, a first `period` column says which side
 * each row is from: current or comparison.
 */
export function csvHeader(columns: readonly Column[], compared: boolean): string {
  const titles = columns.map((column) => field(column.title));
  return line(compared ? ["period", ...titles] : titles);
}

/** Write about 64K characters at a time, always ending on a whole row. */
const CHUNK_LENGTH = 64 * 1024;

export function* csvChunks(
  columns: readonly Column[],
  rows: readonly Row[],
  period: Period,
): Generator<string> {
  const names = columns.map((column) => column.name);
  const fields: string[] = period === undefined ? [] : [period];
  const first = fields.length;
  const lines: string[] = [];
  let length = 0;
  for (const row of rows) {
    let i = first;
    for (const name of names) {
      fields[i] = field(row[name] ?? null);
      i += 1;
    }
    const text = line(fields);
    lines.push(text);
    length += text.length;
    if (length >= CHUNK_LENGTH) {
      const chunk = lines.join("");
      lines.length = 0;
      length = 0;
      yield chunk;
    }
  }
  if (lines.length > 0) {
    yield lines.join("");
  }
}

/** A chat answer's rows, already on the page, as a single string for the browser. */
export function csvRows(columns: readonly Column[], rows: readonly Row[], period: Period): string {
  return [...csvChunks(columns, rows, period)].join("");
}

/** Rows laid out by whoever made them, headings included, as text another tool can read. */
export function csvGrid(rows: readonly (readonly Cell[])[], separator: string): string {
  return rows
    .map((row) => `${row.map((cell) => field(cell, separator)).join(separator)}\r\n`)
    .join("");
}

function line(fields: readonly string[]): string {
  return `${fields.join(",")}\r\n`;
}

/**
 * Quotes a field that holds the separator, a quote, or line break, doubling its quotes. Text that starts
 * like a formula gets a leading apostrophe, so a spreadsheet shows it instead of running it.
 */
function field(value: Cell, separator = ","): string {
  if (value === null) {
    return "";
  }
  if (typeof value !== "string") {
    return String(value);
  }
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /["\r\n]/.test(text) || text.includes(separator)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}
