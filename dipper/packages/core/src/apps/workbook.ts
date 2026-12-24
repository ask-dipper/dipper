import {
  type App,
  type Workbook,
  type WorkbookCell,
  type WorkbookOp,
  type WorkbookSheet,
  MAX_WORKBOOK_CELLS,
  MAX_WORKBOOK_BYTES,
  MAX_SHEETS,
} from "@dipper/contracts";
import type { WarehouseSheet } from "./workbook/warehouse/positions.ts";
import { editTab, requireEditable } from "./workbook/tabs.ts";
import { LineChange, moveCells } from "./workbook/lines.ts";
import { rewriteReferences } from "./workbook/references.ts";
import { applyName, rangesProblem } from "./workbook/names.ts";
import { CommandError } from "../errors.ts";

export type PreparedOp =
  | Exclude<WorkbookOp, { op: "snapshot" | "addWarehouse" | "importCsv" }>
  | (Extract<WorkbookOp, { op: "addWarehouse" }> & { tab: WarehouseSheet });

function cellProblem(cell: WorkbookCell): string | undefined {
  const content = [cell.text, cell.formula, cell.value].filter((v) => v !== undefined);
  if (content.length > 1) {
    return "A cell can hold a value, literal text or a formula. Leave out calculated results.";
  }
  if (typeof cell.value === "number" && !Number.isFinite(cell.value)) {
    return "Use a finite number.";
  }
  return undefined;
}

function sheetProblem(sheets: WorkbookSheet[], id: string, name: string): string | undefined {
  if (sheets.some((sheet) => sheet.id === id)) {
    return "Each sheet needs its own ID.";
  }
  if (sheets.some((sheet) => sheet.name.toLowerCase() === name.toLowerCase())) {
    return "Choose a different tab name. Each sheet needs its own name.";
  }
  return undefined;
}

function containsResults(sheet: WorkbookSheet) {
  if (sheet.kind === "sheet") {
    return false;
  }
  if (Object.keys(sheet.cells).length > 0) {
    return true;
  }
  return sheet.kind === "output"
    ? sheet.label !== undefined || sheet.stale !== undefined
    : sheet.status !== undefined;
}

function definitionProblem(book: Workbook): string | undefined {
  const seen: WorkbookSheet[] = [];
  let count = 0;
  for (const sheet of book.sheets) {
    const duplicate = sheetProblem(seen, sheet.id, sheet.name);
    if (duplicate !== undefined) {
      return duplicate;
    }
    if (containsResults(sheet)) {
      return "A linked sheet stores a source, never its results.";
    }
    seen.push(sheet);
    for (const cell of Object.values(sheet.cells)) {
      const problem = cellProblem(cell);
      if (problem !== undefined) {
        return problem;
      }
      count += 1;
    }
  }
  if (count > MAX_WORKBOOK_CELLS) {
    return "A spreadsheet can have up to 5,000 cells with content or formatting.";
  }
  if (Buffer.byteLength(JSON.stringify(book)) > MAX_WORKBOOK_BYTES) {
    return "This spreadsheet is too large to save. Use less text or fewer cells.";
  }
  return rangesProblem(book);
}

/** Check hand-authored files as well as changes coming from commands. */
export function workbookProblems(app: App): string[] {
  if (app.workbook === undefined) {
    return [];
  }
  if (
    !Array.isArray(app.layout) ||
    app.layout.length !== 0 ||
    app.datasets !== undefined ||
    app.inputs !== undefined ||
    app.document !== undefined ||
    app.sketch !== undefined ||
    app.callouts !== undefined
  ) {
    return ["A spreadsheet needs an empty layout and no dashboard inputs, datasets or sketches."];
  }
  const problem = definitionProblem(app.workbook);
  return problem === undefined ? [] : [problem];
}

export function requireDashboard(app: App): void {
  if (app.workbook !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Read the spreadsheet with app.get and use app.workbook.edit to change its cells or named ranges.",
    );
  }
  if (app.custom !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Read the custom app with app.custom.get and use app.custom.edit to change its files or capabilities.",
    );
  }
}

function replaceCells(
  sheet: WorkbookSheet,
  cells: Record<string, WorkbookCell | null>,
): WorkbookOp {
  const previous: Record<string, WorkbookCell | null> = {};
  for (const [address, cell] of Object.entries(cells)) {
    previous[address] = sheet.cells[address] ?? null;
    if (cell === null) {
      Reflect.deleteProperty(sheet.cells, address);
    } else {
      const problem = cellProblem(cell);
      if (problem !== undefined) {
        throw new CommandError("invalid_input", problem);
      }
      sheet.cells[address] = cell;
    }
  }
  return { op: "setCells", sheetId: sheet.id, cells: previous };
}

function addSheet(
  sheets: WorkbookSheet[],
  op: Extract<PreparedOp, { op: "addSheet" | "addOutput" | "addWarehouse" }>,
): WorkbookOp {
  const id = op.sheetId;
  const problem = sheetProblem(sheets, id, op.name);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
  if (sheets.length >= MAX_SHEETS) {
    throw new CommandError("invalid_input", "A spreadsheet can have up to 20 sheets.");
  }
  const common = { id, name: op.name, cells: {} };
  sheets.push(
    op.op === "addWarehouse"
      ? op.tab
      : op.op === "addOutput"
        ? { ...common, kind: "output", source: op.source }
        : { ...common, kind: "sheet" },
  );
  return { op: "removeSheet", sheetId: id };
}

async function apply(book: Workbook, op: PreparedOp): Promise<WorkbookOp | WorkbookOp[]> {
  const { sheets } = book;
  const id = op.sheetId;
  if (op.op === "addSheet" || op.op === "addOutput" || op.op === "addWarehouse") {
    return addSheet(sheets, op);
  }
  if (op.op === "defineRange" || op.op === "removeRange") {
    return applyName(book, op);
  }
  const sheet = sheets.find((item) => item.id === id);
  if (sheet === undefined) {
    throw new CommandError("invalid_input", "Choose an existing sheet ID from app.get.");
  }
  return changeSheet(book, sheet, op);
}
// Check names at each step, before an ambiguous intermediate name can redirect a formula.
function checkTabIdentity(book: Workbook, op: PreparedOp) {
  if (op.op !== "duplicateSheet" && op.op !== "renameSheet") {
    return;
  }
  const others =
    op.op === "renameSheet" ? book.sheets.filter((item) => item.id !== op.sheetId) : book.sheets;
  const problem = sheetProblem(others, op.op === "duplicateSheet" ? op.id : op.sheetId, op.name);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
}
async function changeSheet(
  book: Workbook,
  sheet: WorkbookSheet,
  op: Exclude<
    PreparedOp,
    { op: "addSheet" | "addWarehouse" | "addOutput" | "defineRange" | "removeRange" }
  >,
): Promise<WorkbookOp | WorkbookOp[]> {
  if (!("axis" in op) && op.op !== "setCells" && op.op !== "setSizes") {
    checkTabIdentity(book, op);
    return editTab(book, sheet, op, rewriteReferences);
  }
  requireEditable(sheet);
  if ("axis" in op) {
    const inverse = moveCells(book, sheet, new LineChange(op));
    await rewriteReferences(book, op);
    return inverse;
  }
  if (op.op === "setCells") {
    return replaceCells(sheet, op.cells);
  }
  return resize(sheet, op.sizes);
}
function resize(
  sheet: WorkbookSheet,
  sizes: NonNullable<WorkbookSheet["sizes"]> | null,
): WorkbookOp {
  const previous = sheet.sizes ?? null;
  if (sizes === null) {
    Reflect.deleteProperty(sheet, "sizes");
  } else {
    sheet.sizes = sizes;
  }
  return { op: "setSizes", sheetId: sheet.id, sizes: previous };
}

/** Apply the whole change to a private copy. Its inverse is itself an ordinary revision-checked edit. */
export async function editWorkbook(
  current: Workbook,
  revision: number,
  ops: PreparedOp[],
): Promise<{ workbook: Workbook; undo: WorkbookOp[] }> {
  if (current.revision !== revision) {
    throw new CommandError(
      "conflict",
      "This spreadsheet changed since you opened it. Reopen it before editing again.",
    );
  }
  if (current.revision >= Number.MAX_SAFE_INTEGER) {
    throw new CommandError("invalid_input", "This spreadsheet has reached its revision limit.");
  }
  const workbook = structuredClone(current);
  const inverses: (WorkbookOp | WorkbookOp[])[] = [];
  for (const op of ops) {
    inverses.push(await apply(workbook, op));
  }
  const undo = inverses.reverse().flat();
  if (undo.length > 100) {
    throw new CommandError(
      "invalid_input",
      "Split these edits into smaller batches so each change can be undone.",
    );
  }
  workbook.revision += 1;
  const problem = definitionProblem(workbook);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
  return { workbook, undo };
}
