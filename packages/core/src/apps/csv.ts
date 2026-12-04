// A dataset's rows as CSV (RFC 4180), written a page at a time, straight from Cube with no browser.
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
  const titles = columns.map((column) => column.title);
  return line(compared ? ["period", ...titles] : titles);
}

/** The rows' lines, with the period first when there is a comparison. */
export function csvRows(columns: readonly Column[], rows: readonly Row[], period: Period): string {
  const names = columns.map((column) => column.name);
  const cells = (row: Row): Cell[] => names.map((name) => row[name] ?? null);
  return rows
    .map((row) => line(period === undefined ? cells(row) : [period, ...cells(row)]))
    .join("");
}

function line(cells: readonly Cell[]): string {
  return `${cells.map(field).join(",")}\r\n`;
}

/**
 * Quotes a field that holds a comma, quote, or line break, doubling its quotes. Text that starts
 * like a formula gets a leading apostrophe, so a spreadsheet shows it instead of running it.
 */
function field(value: Cell): string {
  if (value === null) {
    return "";
  }
  if (typeof value !== "string") {
    return String(value);
  }
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
