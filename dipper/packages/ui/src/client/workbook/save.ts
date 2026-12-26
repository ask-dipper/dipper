import type {
  Workbook,
  WorkbookCell,
  WorkbookOp,
  WorkbookSaved,
  WorkbookSheet,
} from "@dipper/core/browser";
import { MAX_WORKBOOK_CELLS } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { readOnly } from "./structure.ts";
import { ApiError } from "../response.ts";

export type SaveState =
  | { readonly status: "saved" | "saving" }
  | { readonly status: "failed"; readonly retry: boolean; readonly message: string };
export interface Writer {
  readonly change: (sheets: WorkbookSheet[]) => void;
  readonly structure: (next: Workbook, edit: StructureEdit) => void;
  readonly accept: (book: Workbook) => void;
  readonly snapshot: () => Workbook;
  readonly pending: () => boolean;
  readonly flush: () => Promise<void>;
  readonly retry: () => void;
}
type Send = (revision: number, ops: WorkbookOp[]) => Promise<WorkbookSaved>;

/** The grid omits disabled emphasis and returns lowercase colors. Neither is a user edit. */
function comparable(cell: WorkbookCell | undefined) {
  const result = { ...cell };
  for (const key of ["bold", "italic", "underline", "strike"] as const) {
    if (result[key] === false) {
      Reflect.deleteProperty(result, key);
    }
  }
  if (result.fill !== undefined) {
    result.fill = result.fill.toLowerCase();
  }
  if (result.color !== undefined) {
    result.color = result.color.toLowerCase();
  }
  return result;
}

function cellChanges(
  sheetId: string,
  from: WorkbookSheet["cells"],
  to: WorkbookSheet["cells"],
): WorkbookOp[] {
  const edits: [string, WorkbookCell | null][] = [];
  for (const address of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const previous = from[address];
    const next = to[address];
    if (!Value.Equal(previous, next) && !Value.Equal(comparable(previous), comparable(next))) {
      edits.push([address, next ?? null]);
    }
  }
  // A move can touch twice as many addresses as there are cells. Keep both halves
  // in one revision, within the per-operation limit for both the edit and its undo.
  const ops: WorkbookOp[] = [];
  for (let start = 0; start < edits.length; start += MAX_WORKBOOK_CELLS) {
    const cells = Object.fromEntries(edits.slice(start, start + MAX_WORKBOOK_CELLS));
    ops.push({ op: "setCells", sheetId, cells });
  }
  return ops;
}

function sizeChanges(
  sheetId: string,
  from: WorkbookSheet["sizes"],
  to: WorkbookSheet["sizes"],
): WorkbookOp[] {
  return Value.Equal(from, to) ? [] : [{ op: "setSizes", sheetId, sizes: to ?? null }];
}

/** The editor appends sheets. Undo can remove a suffix or replace it with another addition. */
export function changes(before: WorkbookSheet[], after: WorkbookSheet[]): WorkbookOp[] {
  const ops: WorkbookOp[] = [];
  let common = 0;
  for (const sheet of before) {
    const next = after[common];
    if (next?.id !== sheet.id || next.name !== sheet.name) {
      break;
    }
    if (sheet.kind === "sheet") {
      ops.push(
        ...cellChanges(sheet.id, sheet.cells, next.cells),
        ...sizeChanges(sheet.id, sheet.sizes, next.sizes),
      );
    }
    common += 1;
  }
  for (const sheet of before.slice(common).reverse()) {
    ops.push(
      ...cellChanges(sheet.id, sheet.cells, {}),
      ...sizeChanges(sheet.id, sheet.sizes, undefined),
      { op: "removeSheet", sheetId: sheet.id },
    );
  }
  for (const sheet of after.slice(common)) {
    ops.push(
      { op: "addSheet", sheetId: sheet.id, name: sheet.name },
      ...cellChanges(sheet.id, {}, sheet.cells),
      ...sizeChanges(sheet.id, undefined, sheet.sizes),
    );
  }
  return ops;
}

export function availableCells(sheets: WorkbookSheet[]): number {
  const count = sheets
    .filter((s) => s.kind === "sheet")
    .reduce((sum, sheet) => sum + Object.keys(sheet.cells).length, 0);
  return MAX_WORKBOOK_CELLS - count;
}

function checkSize(sheets: WorkbookSheet[]) {
  if (availableCells(sheets) < 0) {
    throw new ApiError(
      "Up to 5,000 cells can have content or formatting. Undo the change or clear some cells, then retry.",
      { code: "invalid_input" },
    );
  }
}

function retainSources(book: Workbook, grids: WorkbookSheet[]) {
  const sources = new Map(book.sheets.filter(readOnly).map((sheet) => [sheet.id, sheet]));
  return grids.map((sheet) => sources.get(sheet.id) ?? sheet);
}

function failureOf(error: unknown): SaveState {
  const known = error instanceof ApiError;
  return {
    status: "failed",
    retry: !known || error.code === undefined || error.code === "invalid_input",
    message: known ? error.message : "Couldn’t save your changes.",
  };
}

interface StructureEdit {
  readonly ops: WorkbookOp[];
  readonly saved: (response: WorkbookSaved) => void;
  readonly restore: (error: unknown) => boolean;
}
interface Gesture {
  readonly target: Workbook;
  readonly structure?: StructureEdit;
}

// Keep structural commands in the same queue as cell and size edits.
// Once a move succeeds the next delta must start at the moved addresses.
async function persist(send: Send, stored: Workbook, { target, structure }: Gesture) {
  checkSize(target.sheets);
  const ops = structure?.ops ?? changes(stored.sheets, target.sheets);
  if (ops.length === 0) {
    return stored;
  }
  const saved = await send(stored.revision, ops);
  structure?.saved(saved);
  return { ...target, revision: saved.revision };
}

// A rejected paste can be undone before a retry. A structural command
// always keeps its own place in the queue and can never become a cell diff.
function retrySave(state: SaveState, waiting: Gesture[], wanted: Workbook, start: () => void) {
  if (state.status !== "failed" || !state.retry) {
    return;
  }
  if (!waiting.some((gesture) => gesture.structure)) {
    waiting.splice(0, waiting.length, { target: wanted });
  }
  start();
}

/** Only one save at a time. Keep each gesture intact so a paste cannot absorb a later scratch edit.
 * A conflict or lost access must never advance the revision the person actually saw. */
export function workbookWriter(
  book: Workbook,
  send: Send,
  notify: (state: SaveState) => void,
): Writer {
  let stored = book;
  let wanted = book;
  const waiting: Gesture[] = [];
  let state: SaveState = { status: "saved" };
  let running = Promise.resolve();
  function show(next: SaveState) {
    state = next;
    notify(next);
  }
  async function write() {
    show({ status: "saving" });
    while (waiting[0]) {
      stored = await persist(send, stored, waiting[0]);
      waiting.shift();
    }
    show({ status: "saved" });
  }
  function start() {
    running = write().catch((error: unknown) => {
      // Only roll back an untouched preview. Keep later user input visible on
      // failure and stop before sending anything against the wrong addresses.
      if (waiting.length === 1 && waiting[0]?.structure?.restore(error) === true) {
        waiting.shift();
        wanted = stored;
        show({ status: "saved" });
      } else {
        show(failureOf(error));
      }
    });
  }
  function enqueue(target: Workbook, structure?: StructureEdit) {
    wanted = target;
    waiting.push(structure ? { target, structure } : { target });
    if (state.status === "saved") {
      start();
    }
  }
  return {
    structure: enqueue,
    accept(next) {
      stored = next;
      wanted = next;
    },
    change(grids) {
      const sheets = retainSources(wanted, grids);
      if (!Value.Equal(sheets, wanted.sheets)) {
        enqueue({ ...wanted, sheets });
      }
    },
    pending: () => state.status !== "saved",
    snapshot: () => ({ ...wanted, revision: stored.revision }),
    flush: async () => running,
    retry: () => {
      retrySave(state, waiting, wanted, start);
    },
  };
}
