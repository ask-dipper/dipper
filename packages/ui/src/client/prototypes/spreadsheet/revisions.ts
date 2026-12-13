// Each undo step keeps the published workbook and its editable draft together.
// Moving a format or a standalone value into the published copy must leave pending inputs alone.
import { model } from "./plan.ts";
import { byCell, cells, dependents, fixed, type Area, type SheetState } from "./ranges.ts";
import type { Snapshot } from "./draft.tsx";

export interface Revision {
  published: Snapshot;
  draft: Snapshot;
}
function protectedRange(area: Area): boolean {
  return area.locked || area.users.length > 0;
}
function affected(workbook: Snapshot, name: string, id: string): boolean {
  const book = model(workbook.inputs, workbook.refreshed);
  const pages = workbook.sheets.map((sheet) => ({ sheet, values: fixed(book, sheet.name) }));
  const page = pages.find((p) => p.sheet.name === name);
  if (!page) {
    return false;
  }
  const range = byCell(page.sheet.ranges).get(id);
  return (range !== undefined && protectedRange(range)) || dependents(id, page, pages).length > 0;
}
function overlaps(a: Area, b: Area): boolean {
  if (a.name.toLowerCase() === b.name.toLowerCase()) {
    return true;
  }
  if (a.block === true || b.block === true) {
    return false;
  }
  const ids = new Set(cells(a.ref));
  return cells(b.ref).some((id) => ids.has(id));
}
// Only the one name edited in the dialog can go live. A pending rename may
// have freed an address or name which is still occupied in the published copy.
function liveRanges(
  workbook: Snapshot,
  live: SheetState,
  old: SheetState,
  next: SheetState,
): Area[] {
  const changed = next.ranges.find((r) => !old.ranges.includes(r));
  const removed = old.ranges.find((r) => !next.ranges.includes(r));
  const id = changed?.id ?? removed?.id;
  const original = live.ranges.find((r) => r.id === id);
  if ([original, removed, changed].some((r) => r !== undefined && protectedRange(r))) {
    return live.ranges;
  }
  const rest = live.ranges.filter((r) => r.id !== id);
  if (!changed) {
    return rest;
  }
  const taken = workbook.sheets.some(
    (s) =>
      s.name !== live.name &&
      s.ranges.some((r) => r.name.toLowerCase() === changed.name.toLowerCase()),
  );
  if (taken || rest.some((r) => overlaps(r, changed))) {
    return live.ranges;
  }
  return [...rest, changed];
}
function replace(workbook: Snapshot, sheet: SheetState): Snapshot {
  return { ...workbook, sheets: workbook.sheets.map((s) => (s.name === sheet.name ? sheet : s)) };
}
export function editSheet(previous: Revision, next: SheetState): Revision {
  const { published, draft } = previous;
  const live = published.sheets.find((s) => s.name === next.name);
  const old = draft.sheets.find((s) => s.name === next.name);
  if (!old || !live) {
    throw new Error("Unknown worksheet");
  }
  const notes = { ...live.notes };
  for (const [id, value] of Object.entries(next.notes)) {
    if (value === old.notes[id]) {
      continue;
    }
    if (!affected(published, next.name, id) && !affected(draft, next.name, id)) {
      notes[id] = value;
    }
  }
  const ranges = next.ranges === old.ranges ? live.ranges : liveRanges(published, live, old, next);
  const updated = { ...live, formats: next.formats, notes, ranges };
  return { published: replace(published, updated), draft: replace(draft, next) };
}
