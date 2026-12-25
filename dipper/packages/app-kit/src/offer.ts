// The rows a component offers as "Export what's shown", checked before the page gets them, so the
// code's author hears what is wrong. The page checks them again
// (components/kinds/custom/messages.ts in packages/ui), with the same limits.
import type { Cell, OfferedDownload } from "./types.ts";

const MOST_ROWS = 10_000;
const MOST_COLUMNS = 200;
const LONGEST_NAME = 120;
const LONGEST_COLUMN = 200;

function refuse(why: string): never {
  throw new Error(`offerDownload: ${why}`);
}

/** The cell as a file holds it. What isn't a value, such as 0 / 0, is an empty cell. */
function cellOf(value: unknown, where: string): Cell {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  return typeof value === "string" || typeof value === "boolean"
    ? value
    : refuse(`${where} must be text, a number, true, false or null.`);
}

const fits = (text: string, longest: number): boolean => text !== "" && text.length <= longest;

/** The offer with only its own columns, or an error that says why it can't be a file. */
export function fileOf({ name, columns, rows }: OfferedDownload): OfferedDownload {
  if (!fits(name, LONGEST_NAME)) {
    refuse(`name must have 1 to ${String(LONGEST_NAME)} characters.`);
  }
  if (columns.length === 0 || columns.length > MOST_COLUMNS) {
    refuse(`give 1 to ${String(MOST_COLUMNS)} columns.`);
  }
  if (rows.length > MOST_ROWS) {
    refuse(
      `it has ${rows.length.toLocaleString("en-US")} rows, and a file holds at most ${MOST_ROWS.toLocaleString("en-US")}.`,
    );
  }
  const names = columns.map((column) => (typeof column === "string" ? column : column.name));
  if (!names.every((column) => fits(column, LONGEST_COLUMN))) {
    refuse(`each column's name must have 1 to ${String(LONGEST_COLUMN)} characters.`);
  }
  return {
    name,
    columns: columns.map((column) => {
      if (typeof column === "string") {
        return column;
      }
      const { name: key, title = key } = column;
      return { name: key, title: title.slice(0, LONGEST_COLUMN) };
    }),
    rows: rows.map((row, i) =>
      Object.fromEntries(
        names.map((column) => [column, cellOf(row[column], `row ${String(i + 1)}, ${column}`)]),
      ),
    ),
  };
}
