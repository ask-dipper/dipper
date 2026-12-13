import { createHmac } from "node:crypto";
import {
  addressOf,
  type WorkbookCell,
  type WorkbookSheet,
  type WarehouseSource,
  type WarehousePlacement,
} from "@dipper/contracts";
import type { Context } from "../../../command.ts";
import { invalidInput } from "../../../errors.ts";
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
  return {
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

/** Positions come from the definition. Query order is never a spreadsheet coordinate. */
export function render(
  table: Table,
  received: WarehousePlacement,
  saved: WarehousePlacement,
): WorkbookSheet["cells"] {
  const cells: WorkbookSheet["cells"] = {};
  const rows = new Map(received.rows.map((key, i) => [key, table.rows[i]]));
  const columns = new Map(received.columns.map((key, i) => [key, i]));
  for (const [c, key] of saved.columns.entries()) {
    const index = columns.get(key);
    const column = index === undefined ? undefined : table.columns[index];
    if (index === undefined || !column) {
      throw invalidInput("A warehouse column is missing. Review the source before refreshing.");
    }
    cells[addressOf(0, c)] = { text: column.title, bold: true };
    for (const [r, id] of saved.rows.entries()) {
      const source = rows.get(id);
      if (!source) {
        throw invalidInput("A warehouse row is missing. Review the source before refreshing.");
      }
      const cell = formatted(source.values[index] ?? null, source.formats[index]);
      if (cell) {
        cells[addressOf(r + 1, c)] = cell;
      }
    }
  }
  return cells;
}
