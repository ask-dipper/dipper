// A dataset's rows as a slide deck draws them, on its page and in every file it exports.

export interface SlideTable {
  readonly columns: readonly string[];
  readonly rows: readonly Readonly<Record<string, string | number>>[];
}

function slideCell(value: unknown): string | number {
  if (typeof value === "number" || typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  return value === null || value === undefined ? "" : JSON.stringify(value);
}

/** The rows with their cells as text and numbers, under the first row's columns. */
export function slideTable(rows: readonly Readonly<Record<string, unknown>>[]): SlideTable {
  const columns = Object.keys(rows[0] ?? {});
  return {
    columns,
    rows: rows.map((row) =>
      Object.fromEntries(columns.map((name) => [name, slideCell(row[name])])),
    ),
  };
}
