import type { Workbook } from "@dipper/core/browser";
import { mergeWorksheetSnapshotWithDefault, type createUniver } from "@univerjs/presets";
import {
  InsertSheetMutation,
  RemoveSheetMutation,
  SetWorksheetOrderMutation,
  SetWorksheetNameMutation,
  SetWorksheetDefaultStyleMutation,
  type FWorkbook,
  type IInsertSheetMutationParams,
  type IRemoveSheetMutationParams,
  type ISetWorksheetOrderMutationParams,
  type ISetWorksheetNameMutationParams,
  type ISetWorksheetDefaultStyleMutationParams,
} from "@univerjs/preset-sheets-core";
import { sheetData } from "./cells.ts";
import { readOnly } from "./structure.ts";

type Api = ReturnType<typeof createUniver>["univerAPI"];

interface Grid {
  api: Api;
  book: FWorkbook;
  family: string;
  fill: string;
}

// Keep the selected sheet alive when another tab moves or disappears.
// Use stable IDs throughout, including when undo restores a deleted tab.
function removeTabs({ api, book }: Grid, before: Workbook, after: Workbook) {
  const ids = new Set(after.sheets.map((s) => s.id));
  for (const sheet of before.sheets) {
    if (ids.has(sheet.id)) {
      continue;
    }
    const first = after.sheets[0];
    if (first && book.getActiveSheet().getSheetId() === sheet.id) {
      book.setActiveSheet(first.id);
    }
    api.syncExecuteCommand<IRemoveSheetMutationParams>(RemoveSheetMutation.id, {
      unitId: book.getId(),
      subUnitId: sheet.id,
      subUnitName: sheet.name,
    });
  }
}

export function repaintTabs(grid: Grid, before: Workbook, after: Workbook): void {
  const { api, book, family, fill } = grid;
  const unitId = book.getId();
  removeTabs(grid, before, after);
  for (const [index, sheet] of after.sheets.entries()) {
    const previous = before.sheets.find((s) => s.id === sheet.id);
    if (!previous) {
      api.syncExecuteCommand<IInsertSheetMutationParams>(InsertSheetMutation.id, {
        unitId,
        index,
        sheet: mergeWorksheetSnapshotWithDefault(sheetData(sheet, family, fill)),
      });
      continue;
    }
    const target = { unitId, subUnitId: sheet.id };
    if (previous.name !== sheet.name) {
      api.syncExecuteCommand<ISetWorksheetNameMutationParams>(SetWorksheetNameMutation.id, {
        ...target,
        oldName: previous.name,
        name: sheet.name,
      });
    }
    if (readOnly(previous) !== readOnly(sheet)) {
      api.syncExecuteCommand<ISetWorksheetDefaultStyleMutationParams>(
        SetWorksheetDefaultStyleMutation.id,
        {
          ...target,
          defaultStyle: { ff: family, ...(readOnly(sheet) ? { bg: { rgb: fill } } : {}) },
        },
      );
    }
    const fromOrder = book.getSheets().findIndex((s) => s.getSheetId() === sheet.id);
    if (fromOrder !== index) {
      api.syncExecuteCommand<ISetWorksheetOrderMutationParams>(SetWorksheetOrderMutation.id, {
        ...target,
        fromOrder,
        toOrder: index,
      });
    }
  }
}
