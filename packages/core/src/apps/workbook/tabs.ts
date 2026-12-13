import { MAX_SHEETS, type Workbook, type WorkbookOp, type WorkbookSheet } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";

export type TabOp = Extract<
  WorkbookOp,
  {
    op:
      "renameSheet" | "duplicateSheet" | "moveSheet" | "lockSheet" | "deleteSheet" | "removeSheet";
  }
>;

export function requireEditable(sheet: WorkbookSheet): void {
  if (sheet.kind !== "sheet") {
    throw new CommandError(
      "invalid_input",
      "This tab is read-only. Change the source or make an editable snapshot.",
    );
  }
  requireUnlocked(sheet);
}

function requireUnlocked(sheet: WorkbookSheet) {
  if (sheet.kind === "sheet" && sheet.locked === true) {
    throw new CommandError(
      "invalid_input",
      `Unlock ${sheet.name} before making changes. Any editor can unlock this sheet.`,
    );
  }
}

function move(sheets: WorkbookSheet[], sheet: WorkbookSheet, position: number): WorkbookOp {
  if (position > sheets.length) {
    throw new CommandError("invalid_input", "Choose a position within the current tabs.");
  }
  const index = sheets.indexOf(sheet);
  sheets.splice(index, 1);
  sheets.splice(position - 1, 0, sheet);
  return { op: "moveSheet", sheetId: sheet.id, position: index + 1 };
}

function duplicate(
  sheets: WorkbookSheet[],
  sheet: WorkbookSheet,
  op: Extract<TabOp, { op: "duplicateSheet" }>,
): WorkbookOp {
  if (sheet.kind !== "sheet") {
    throw new CommandError(
      "invalid_input",
      "Duplicate an ordinary sheet. Source tabs stay read-only.",
    );
  }
  if (sheets.length >= MAX_SHEETS) {
    throw new CommandError("invalid_input", "A spreadsheet can have up to 20 sheets.");
  }
  const copy: WorkbookSheet = {
    kind: "sheet",
    name: op.name,
    id: op.id,
    cells: structuredClone(sheet.cells),
  };
  if (sheet.sizes) {
    copy.sizes = structuredClone(sheet.sizes);
  }
  sheets.splice(sheets.indexOf(sheet) + 1, 0, copy);
  return { op: "deleteSheet", sheetId: copy.id, name: copy.name };
}
function lock(sheet: WorkbookSheet, locked: boolean): WorkbookOp {
  if (sheet.kind !== "sheet") {
    throw new CommandError("invalid_input", "Warehouse and linked tabs always stay read-only.");
  }
  const previous = sheet.locked === true;
  if (locked) {
    sheet.locked = true;
  } else {
    Reflect.deleteProperty(sheet, "locked");
  }
  return { op: "lockSheet", sheetId: sheet.id, locked: previous };
}

function restore(sheet: WorkbookSheet): WorkbookOp[] {
  const sheetId = sheet.id;
  const name = sheet.name;
  if (sheet.kind === "warehouse") {
    return [
      { op: "addWarehouse", sheetId, name, source: sheet.source, preview: sheet.placement.preview },
    ];
  }
  if (sheet.kind === "output") {
    return [{ op: "addOutput", sheetId, name, source: sheet.source }];
  }
  const undo: WorkbookOp[] = [{ op: "addSheet", sheetId, name }];
  if (Object.keys(sheet.cells).length) {
    undo.push({ op: "setCells", sheetId, cells: sheet.cells });
  }
  if (sheet.sizes) {
    undo.push({ op: "setSizes", sheetId, sizes: sheet.sizes });
  }
  return undo;
}

function remove(
  sheets: WorkbookSheet[],
  sheet: WorkbookSheet,
  op: Extract<TabOp, { op: "deleteSheet" | "removeSheet" }>,
): WorkbookOp[] {
  requireUnlocked(sheet);
  const index = sheets.indexOf(sheet);
  const last = index === sheets.length - 1;
  if (sheets.length <= 1) {
    throw new CommandError("invalid_input", "Keep at least one sheet in this workbook.");
  }
  if (op.op === "deleteSheet" && op.name !== sheet.name) {
    throw new CommandError(
      "invalid_input",
      "Confirm the current sheet name before deleting this tab.",
    );
  }
  if (op.op === "removeSheet" && (!last || sheet.sizes || Object.keys(sheet.cells).length)) {
    throw new CommandError(
      "invalid_input",
      "Only an empty last sheet with default sizes can be removed. Keep at least one sheet.",
    );
  }
  const undo = restore(sheet);
  sheets.splice(index, 1);
  if (!last) {
    undo.push({ op: "moveSheet", sheetId: sheet.id, position: index + 1 });
  }
  return undo;
}

export async function editTab(
  book: Workbook,
  sheet: WorkbookSheet,
  op: TabOp,
  rewriteReferences: (book: Workbook, op: Extract<TabOp, { op: "renameSheet" }>) => Promise<void>,
): Promise<WorkbookOp | WorkbookOp[]> {
  switch (op.op) {
    case "moveSheet":
      return move(book.sheets, sheet, op.position);
    case "lockSheet":
      return lock(sheet, op.locked);
    case "duplicateSheet":
      return duplicate(book.sheets, sheet, op);
    case "renameSheet": {
      const name = sheet.name;
      await rewriteReferences(book, op);
      sheet.name = op.name;
      return { op: "renameSheet", sheetId: sheet.id, name };
    }
    case "deleteSheet":
    case "removeSheet":
      return remove(book.sheets, sheet, op);
  }
}
