// Patch the existing grid. Dipper's operation already moved the formulas,
// names and sizes, so replaying a native move would move references twice.
import { definedReference, type Workbook, type WorkbookSheet } from "@dipper/core/browser";
import type { createUniver } from "@univerjs/presets";
import {
  SetColDataMutation,
  SetRangeValuesMutation,
  SetRowDataMutation,
  type FWorkbook,
  type ISetColDataMutationParams,
  type ISetRangeValuesMutationParams,
  type ISetRowDataMutationParams,
} from "@univerjs/preset-sheets-core";
import { sheetPatch } from "./cells.ts";
import type { Focus } from "./structure.ts";

export type Api = ReturnType<typeof createUniver>["univerAPI"];

function updateSheet(api: Api, unitId: string, before: WorkbookSheet, after: WorkbookSheet) {
  const target = { unitId, subUnitId: after.id };
  const { rowData, columnData, cellValue } = sheetPatch(before, after);
  if (Object.keys(rowData).length) {
    api.syncExecuteCommand<ISetRowDataMutationParams>(SetRowDataMutation.id, {
      ...target,
      rowData,
    });
  }
  if (Object.keys(columnData).length) {
    api.syncExecuteCommand<ISetColDataMutationParams>(SetColDataMutation.id, {
      ...target,
      columnData,
    });
  }
  if (Object.keys(cellValue).length) {
    api.syncExecuteCommand<ISetRangeValuesMutationParams>(SetRangeValuesMutation.id, {
      ...target,
      cellValue,
      isOverrideStyle: true,
    });
  }
}

function moveNames(book: FWorkbook, before: Workbook, after: Workbook) {
  const keep = new Set(after.ranges?.map((item) => item.name));
  for (const item of before.ranges ?? []) {
    if (!keep.has(item.name)) {
      book.deleteDefinedName(item.name);
    }
  }
  for (const item of after.ranges ?? []) {
    const sheet = book.getSheetBySheetId(item.sheetId);
    const name = book.getDefinedName(item.name);
    if (!sheet) {
      continue;
    }
    const reference = definedReference(sheet.getSheetName(), item.range);
    if (!name) {
      book.insertDefinedName(item.name, reference);
    } else if (name.getFormulaOrRefString() !== reference) {
      name.setRef(reference);
    }
  }
}

export function repaint(api: Api, book: FWorkbook, before: Workbook, after: Workbook): void {
  moveNames(book, before, after);
  for (const sheet of after.sheets) {
    const previous = before.sheets.find((item) => item.id === sheet.id);
    if (previous) {
      updateSheet(api, book.getId(), previous, sheet);
    }
  }
  // Row and column data mutations update the model but leave the canvas
  // geometry cached. Recalculate it before the next pointer hit test.
  const active = book.getActiveSheet();
  active.getSkeleton()?.makeDirty(true);
  active.refreshCanvas();
}

export function focusLines(book: FWorkbook, focus: Focus | undefined): void {
  if (!focus || !book.getSheetBySheetId(focus.sheetId)) {
    return;
  }
  if (book.getActiveSheet().getSheetId() !== focus.sheetId) {
    book.setActiveSheet(focus.sheetId);
  }
  const sheet = book.getActiveSheet();
  sheet.setActiveRange(sheet.getRange(focus.range));
  const view = focus.view;
  const visible = sheet.getVisibleRange();
  // Preserve partial scroll offsets too. Only scroll if we moved out of view.
  if (view && (visible?.startRow !== view.startRow || visible.startColumn !== view.startColumn)) {
    sheet.scrollToCell(view.startRow, view.startColumn);
  }
}
