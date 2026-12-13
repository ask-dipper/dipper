import { createHmac } from "node:crypto";
import {
  addressOf,
  type WorkbookCell,
  type WorkbookSheet,
  type WarehouseSource,
  type WarehousePlacement,
} from "@dipper/contracts";
import type { Context } from "../../../command.ts";

import type { Table } from "./layout.ts";

export type WarehouseSheet = Extract<WorkbookSheet, { kind: "warehouse" }>;

// Unsalted hashes would make short dimension values easy to guess from a shared file.
// Use a separate namespace for positions. A key rotation can never redirect an address.
function signer(context: Context) {
  const key = createHmac("sha256", context.cube.secret)
    .update("dipper/workbook/positions/v1")
    .digest();
  return (value: unknown) => createHmac("sha256", key).update(JSON.stringify(value)).digest("hex");
}

export function positions(
  context: Context,
  source: WarehouseSource,
  table: Table,
): WarehousePlacement {
  const sign = signer(context);
  const canonical = JSON.stringify(source, (_key, entry: unknown) =>
    typeof entry === "object" && entry !== null && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).toSorted(([a], [b]) => a.localeCompare(b)))
      : entry,
  );
  const firstMetric =
    source.layout === "monthly"
      ? (source.dataset.dimensions?.length ?? 0) + 1
      : table.columns.length - (source.dataset.measures?.length ?? 0);
  const gaps = table.rows.flatMap((row, r) =>
    row.values.flatMap((v, c) =>
      v === null && c >= firstMetric ? [r * table.columns.length + c] : [],
    ),
  );
  return {
    ...(gaps.length ? { gaps } : {}),
    rows: table.rows.map((row) => sign(["row", row.key])),
    columns: table.columns.map((column) => sign(["column", column.key])),
    preview: sign(["preview", canonical, table]),
    refreshedAt: context.now().toISOString(),
  };
}

function formatted(
  value: string | number | boolean | null,
  format?: string,
): WorkbookCell | undefined {
  if (value === null) {
    return undefined;
  }
  if (typeof value === "string") {
    return { text: value };
  }
  return format !== undefined ? { value, format } : { value };
}

// A new reader may query Cube after a missing key has returned. Keep its reserved
// cells unavailable until the refresh that restores those references is accepted.
function available(keys: string[], absent: string[] | undefined) {
  const indexes = new Map(keys.map((key, i) => [key, i]));
  for (const id of absent ?? []) {
    indexes.delete(id);
  }
  return indexes;
}

/** Positions come from the definition. Query order is never a spreadsheet coordinate. */
export function render(
  table: Table,
  received: WarehousePlacement,
  saved: WarehousePlacement,
): WorkbookSheet["cells"] {
  const cells: WorkbookSheet["cells"] = {};
  const rows = available(received.rows, saved.absentRows);
  const columns = available(received.columns, saved.absentColumns);
  const gaps = new Set(received.gaps);
  const reserved = new Set(saved.gaps);
  for (const [c, key] of saved.columns.entries()) {
    const index = columns.get(key);
    const column = index === undefined ? undefined : table.columns[index];
    cells[addressOf(0, c)] = column
      ? { text: column.title, bold: true }
      : { text: "Unavailable", bold: true };
    for (const [r, id] of saved.rows.entries()) {
      const row = reserved.has(r * saved.columns.length + c) ? undefined : rows.get(id);
      const cell = cellAt(table, row, index, gaps);
      if (cell) {
        cells[addressOf(r + 1, c)] = cell;
      }
    }
  }
  return cells;
}

// A missing value must propagate through a direct reference or SUM as an error.
// Blank cells would silently turn into zero.
function cellAt(
  table: Table,
  row: number | undefined,
  column: number | undefined,
  gaps: Set<number>,
) {
  if (row === undefined || column === undefined || gaps.has(row * table.columns.length + column)) {
    return { formula: "=NA()" };
  }
  const data = table.rows[row];
  if (!data) {
    return { formula: "=NA()" };
  }
  return formatted(data.values[column] ?? null, data.formats[column]);
}
