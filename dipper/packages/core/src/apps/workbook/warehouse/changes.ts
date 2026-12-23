import {
  addressOf,
  MAX_WORKBOOK_CELLS,
  SHEET_ROWS,
  SHEET_COLUMNS,
  type WarehousePlacement,
} from "@dipper/contracts";
import { invalidInput } from "../../../errors.ts";

/** The position of an existing key is permanent, even if the source temporarily stops
 * returning it. Add a new key after existing ones, never in a missing key's place. */
function axis(saved: string[], absent: string[], received: string[]) {
  const next = new Set(received);
  const before = new Set(saved);
  const retired = new Set(absent);
  const keys = [...new Set([...saved, ...received])];
  const missing = keys.filter((id) => !next.has(id));
  const changed = keys.map((id) => next.has(id) !== (before.has(id) && !retired.has(id)));
  return { keys, missing, changed };
}

export interface Transition {
  readonly placement: WarehousePlacement;
  readonly changed: string[];
  readonly missing: number;
}

export function transition(old: WarehousePlacement, received: WarehousePlacement): Transition {
  const rows = axis(old.rows, old.absentRows ?? [], received.rows);
  const columns = axis(old.columns, old.absentColumns ?? [], received.columns);
  checkSize(rows.keys.length, columns.keys.length);
  const gaps = remapGaps(received, rows.keys, columns.keys);
  const changed = changedAddresses(old, rows.changed, columns.changed, gaps);
  const { gaps: _original, ...source } = received;
  const placement = {
    ...source,
    ...(gaps.size ? { gaps: [...gaps] } : {}),
    rows: rows.keys,
    columns: columns.keys,
    ...(rows.missing.length ? { absentRows: rows.missing } : {}),
    ...(columns.missing.length ? { absentColumns: columns.missing } : {}),
  };
  return { placement, changed, missing: rows.missing.length + columns.missing.length + gaps.size };
}

function checkSize(height: number, width: number) {
  if (height >= SHEET_ROWS || width > SHEET_COLUMNS || (height + 1) * width > MAX_WORKBOOK_CELLS) {
    throw invalidInput(
      "Keeping existing formula positions would exceed this tab’s size. Ask Dipper for a new, narrower tab.",
    );
  }
}

/** A channel can lose one month even when both axes stay intact. Carry gaps through the
 * same coordinate transform as values, including when another category is inserted. */
function remapGaps(received: WarehousePlacement, rows: string[], columns: string[]) {
  const rowIndex = new Map(rows.map((key, i) => [key, i]));
  const columnIndex = new Map(columns.map((key, i) => [key, i]));
  const width = received.columns.length;
  const gaps = new Set<number>();
  for (const offset of received.gaps ?? []) {
    const r = rowIndex.get(received.rows[Math.floor(offset / width)] ?? "");
    const c = columnIndex.get(received.columns[offset % width] ?? "");
    if (r !== undefined && c !== undefined) {
      gaps.add(r * columns.length + c);
    }
  }
  return gaps;
}

function changedAddresses(
  old: WarehousePlacement,
  rows: boolean[],
  columns: boolean[],
  gaps: Set<number>,
) {
  const previous = new Set(old.gaps);
  const changes: string[] = [];
  for (const [c, column] of columns.entries()) {
    if (column) {
      changes.push(addressOf(0, c));
    }
    for (const [r, row] of rows.entries()) {
      const changed = previous.has(r * old.columns.length + c) !== gaps.has(r * columns.length + c);
      if (row || column || changed) {
        changes.push(addressOf(r + 1, c));
      }
    }
  }
  return changes;
}
