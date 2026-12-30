// A dataset's rows as CSV (RFC 4180), for a download from Cube or a chat answer in the browser.
import { columnLabel } from "@dipper/contracts";
import type { Column } from "../cube/schema.ts";

type Cell = string | number | boolean | null;
type Row = Readonly<Record<string, Cell>>;

/** Which side of a comparison rows are from, or undefined when there is no comparison. */
export type Period = "current" | "comparison" | undefined;

const PERIOD = "period";

/** A column's possible headers, from the one its table shows to one only it can have. */
const headersOf = (column: Column): string[] => [
  columnLabel(column),
  column.title,
  `${column.title} (${column.name})`,
];

/**
 * Each column's header: the name the table shows, or a longer one where two would share it, since
 * a file that is read by header would lose one of them.
 */
function distinctHeaders(columns: readonly Column[], taken: readonly string[]): string[] {
  const choices = columns.map(headersOf);
  const headers = choices.map(([shown = ""]) => shown);
  for (let step = 1; step < 3; step += 1) {
    const uses = Map.groupBy([...taken, ...headers], (header) => header);
    for (const [index, header] of headers.entries()) {
      if ((uses.get(header)?.length ?? 0) > 1) {
        headers[index] = choices[index]?.[step] ?? header;
      }
    }
  }
  return headers;
}

/**
 * The header row, each column under the name its table shows. With a comparison, a first `period`
 * column says which side each row is from: current or comparison.
 */
export function csvHeader(columns: readonly Column[], compared: boolean): string {
  const first = compared ? [PERIOD] : [];
  return line([...first, ...distinctHeaders(columns, first).map(field)]);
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
