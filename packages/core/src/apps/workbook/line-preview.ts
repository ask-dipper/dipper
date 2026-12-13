import type { Workbook } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";
import { applyFormulas, hasFormulas } from "./formula-cells.ts";
import { LineChange, type LineOp, moveCells } from "./lines.ts";

/** Predict a line edit on the displayed copy. The server still owns access,
 * dependencies, the draft decision and the revision, including on undo. */
export async function previewLines(current: Workbook, op: LineOp): Promise<Workbook | string> {
  const book = structuredClone(current);
  const sheet = book.sheets.find((item) => item.id === op.sheetId);
  if (sheet?.kind !== "sheet" || sheet.locked === true) {
    return "Choose an editable sheet or unlock it first.";
  }
  try {
    moveCells(book, sheet, new LineChange(op));
    if (hasFormulas(book)) {
      // Keep the formula engine out of unrelated pages.
      const { formulaUpdates } = await import("./formula-updates.ts");
      applyFormulas(book, formulaUpdates({ book, op }));
    }
    return book;
  } catch (error) {
    if (error instanceof CommandError) {
      return error.message;
    }
    throw error;
  }
}
