import type {
  Workbook,
  WorkbookCell,
  WorkbookOp,
  WorkbookSaved,
  WorkbookSheet,
} from "@dipper/core/browser";
import { MAX_WORKBOOK_CELLS } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { ApiError } from "../response.ts";

export type SaveState =
  | { readonly status: "saved" | "saving" }
  | { readonly status: "failed"; readonly retry: boolean; readonly message: string };
interface Writer {
  readonly change: (sheets: WorkbookSheet[]) => void;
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
    ops.push(
      ...cellChanges(sheet.id, sheet.cells, next.cells),
      ...sizeChanges(sheet.id, sheet.sizes, next.sizes),
    );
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

function checkSize(sheets: WorkbookSheet[]) {
  const count = sheets.reduce((sum, sheet) => sum + Object.keys(sheet.cells).length, 0);
  if (count > MAX_WORKBOOK_CELLS) {
    throw new ApiError(
      "Up to 5,000 cells can have content or formatting. Undo the change or clear some cells, then retry.",
      { code: "invalid_input" },
    );
  }
}

/** Only one save at a time. Keep the latest desired state while awaiting the previous revision.
 * A conflict or lost access must never advance the revision the person actually saw. */
export function workbookWriter(
  book: Workbook,
  send: Send,
  notify: (state: SaveState) => void,
): Writer {
  let { sheets: stored, revision } = book;
  let wanted = stored;
  let state: SaveState = { status: "saved" };
  let running = Promise.resolve();
  function show(next: SaveState) {
    state = next;
    notify(next);
  }
  async function write() {
    show({ status: "saving" });
    while (stored !== wanted) {
      const target = wanted;
      checkSize(target);
      const ops = changes(stored, target);
      if (ops.length > 0) {
        const saved = await send(revision, ops);
        revision = saved.revision;
      }
      stored = target;
    }
    show({ status: "saved" });
  }
  function start() {
    running = write().catch((error: unknown) => {
      const known = error instanceof ApiError;
      show({
        status: "failed",
        retry: !known || error.code === undefined || error.code === "invalid_input",
        message: known ? error.message : "Couldn’t save your changes.",
      });
    });
  }
  return {
    change(sheets: WorkbookSheet[]) {
      if (Value.Equal(sheets, wanted)) {
        return;
      }
      wanted = sheets;
      if (state.status === "saved") {
        start();
      }
    },
    pending: () => state.status !== "saved",
    snapshot: () => ({ version: book.version, sheets: wanted, revision }),
    flush: async () => running,
    retry() {
      if (state.status === "failed" && state.retry) {
        start();
      }
    },
  };
}
