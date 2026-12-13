import type { Workbook } from "@dipper/contracts";
import { editTab, type TabOp } from "./tabs.ts";
import { CommandError } from "../../errors.ts";
import { applyFormulas, hasFormulas } from "./formula-cells.ts";
import { LineChange, type LineOp, moveCells } from "./lines.ts";

type PreviewOp = LineOp | Exclude<TabOp, { op: "removeSheet" | "deleteSheet" }>;

async function updateReferences(
  book: Workbook,
  op: LineOp | Extract<TabOp, { op: "renameSheet" }>,
) {
  if (hasFormulas(book)) {
    // Keep the formula engine out of unrelated pages.
    const { formulaUpdates } = await import("./formula-updates.ts");
    applyFormulas(book, formulaUpdates({ book, op }));
  }
}

/** Predict a structural edit on the displayed copy. The server still owns access,
 * dependencies, the draft decision and the revision, including on undo. */
export async function previewStructure(
  current: Workbook,
  op: PreviewOp,
): Promise<Workbook | string> {
  const book = structuredClone(current);
  const sheet = book.sheets.find((item) => item.id === op.sheetId);
  if (!sheet || ("axis" in op && (sheet.kind !== "sheet" || sheet.locked === true))) {
    return "Choose an editable sheet or unlock it first.";
  }
  try {
    if ("axis" in op) {
      moveCells(book, sheet, new LineChange(op));
      await updateReferences(book, op);
    } else {
      await editTab(book, sheet, op, updateReferences);
    }
    return book;
  } catch (error) {
    if (error instanceof CommandError) {
      return error.message;
    }
    throw error;
  }
}
