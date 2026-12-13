// This is the only runtime import of the spreadsheet UI. Dashboard pages never load it.
import {
  addressOf,
  type Workbook,
  type WorkbookSelection,
  type WorkbookSheet,
} from "@dipper/core/browser";
import {
  AddWorksheetMergeCommand,
  SetBorderBasicCommand,
  SetRangeFontFamilyCommand,
  SetTextRotationCommand,
  SetWorksheetRowAutoHeightMutation,
  UniverSheetsCorePreset,
  type FWorkbook,
  type ISetWorksheetRowAutoHeightMutationParams,
} from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import { CommandType, LocaleType, createUniver, type IWorkbookData } from "@univerjs/presets";
import "@univerjs/preset-sheets-core/lib/index.css";
import { autoRows, readSheet, sheetData } from "./cells.ts";
import type { SheetTab } from "./tabs.tsx";

export type Focus = Pick<WorkbookSelection, "name" | "sheetId" | "range">;

interface EditorOptions {
  readonly focus: Focus | undefined;
  readonly highlight: (focus: Focus | undefined) => void;
  readonly app: string;
  readonly workbook: Workbook;
  readonly editable: boolean;
  readonly changed: (sheets: WorkbookSheet[]) => void;
  readonly selected: (id: string, tabs: SheetTab[]) => void;
}

function initial(app: string, workbook: Workbook, family: string): Partial<IWorkbookData> {
  return {
    id: app,
    name: app,
    sheetOrder: workbook.sheets.map((s) => s.id),
    sheets: Object.fromEntries(
      workbook.sheets.map((sheet) => [sheet.id, sheetData(sheet, family)]),
    ),
  };
}

function authored(book: FWorkbook): WorkbookSheet[] {
  const snapshot = book.save();
  return book.getSheets().map((sheet) => {
    const id = sheet.getSheetId();
    const name = sheet.getSheetName();
    return readSheet({ ...snapshot.sheets[id], id, name }, snapshot.styles, (address) =>
      sheet.getRange(address).getFormula(),
    );
  });
}

/** The permission service initializes its defaults after creation. Keep selection and copy usable,
 * and stop editor and clipboard entry even during that first frame. */
function readOnly(api: ReturnType<typeof createUniver>["univerAPI"], book: FWorkbook) {
  api.setPermissionDialogVisible(false);
  book.setEditable(false);
  const cancel = (event: { cancel?: boolean }) => {
    event.cancel = true;
  };
  const guards = [
    api.addEvent(api.Event.LifeCycleChanged, () => {
      book.setEditable(false);
    }),
    api.addEvent(api.Event.BeforeSheetEditStart, cancel),
    api.addEvent(api.Event.BeforeClipboardPaste, cancel),
  ];
  return () => {
    for (const guard of guards) {
      guard.dispose();
    }
  };
}

function preset(container: HTMLElement, editable: boolean, family: string) {
  return UniverSheetsCorePreset({
    container,
    ribbonType: "simple",
    toolbar: editable,
    contextMenu: false,
    footer: false,
    sheets: { enableFillHandle: editable, protectedRangeShadow: false },
    formulaBar: true,
    menu: {
      [SetRangeFontFamilyCommand.id]: { hidden: true },
      [SetBorderBasicCommand.id]: { hidden: true },
      [SetTextRotationCommand.id]: { hidden: true },
      [AddWorksheetMergeCommand.id]: { hidden: true },
      "sheet.command.set-shrink-to-fit": { hidden: true },
      "sheet.command.add-range-protection-from-toolbar": { hidden: true },
      "ui.operation.open-feature-search": { hidden: true },
      "sheets-formula-ui.operation.calculation-options": { hidden: true },
      "base-ui.operation.toggle-fullscreen": { hidden: true },
    },
    customFontFamily: { override: true, list: [{ value: family, label: family }] },
  });
}

/** Each tab gets a layout engine when first opened. Use a local measurement mutation,
 * so fitting the rows neither changes the saved document nor adds a step to Undo. */
function fitRows(
  api: ReturnType<typeof createUniver>["univerAPI"],
  book: FWorkbook,
  workbook: Workbook,
) {
  const remaining = new Map(workbook.sheets.map((sheet) => [sheet.id, sheet]));
  let frame = 0;
  function measure() {
    const sheet = book.getActiveSheet();
    const id = sheet.getSheetId();
    const source = remaining.get(id);
    const skeleton = sheet.getSkeleton();
    if (!source || !skeleton) {
      return;
    }
    remaining.delete(id);
    const rows = autoRows(source);
    if (rows.length === 0) {
      return;
    }
    const rowsAutoHeightInfo = skeleton.calculateAutoHeightInRange(rows);
    api.syncExecuteCommand<ISetWorksheetRowAutoHeightMutationParams>(
      SetWorksheetRowAutoHeightMutation.id,
      { unitId: book.getId(), subUnitId: id, rowsAutoHeightInfo },
    );
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(measure);
  }
  const active = api.addEvent(api.Event.ActiveSheetChanged, schedule);
  const ready = api.addEvent(api.Event.LifeCycleChanged, schedule);
  schedule();
  return () => {
    active.dispose();
    ready.dispose();
    cancelAnimationFrame(frame);
  };
}

function focusOf(book: FWorkbook): Focus | undefined {
  const sheet = book.getActiveSheet();
  const ranges = sheet.getSelection()?.getActiveRangeList() ?? [];
  if (ranges.length > 1) {
    return undefined;
  }
  const range = ranges[0]?.getRange();
  const first = range ? addressOf(range.startRow, range.startColumn) : "A1";
  const last = range ? addressOf(range.endRow, range.endColumn) : first;
  return {
    sheetId: sheet.getSheetId(),
    name: sheet.getSheetName(),
    range: first === last ? first : `${first}:${last}`,
  };
}

function followSelection(book: FWorkbook, options: EditorOptions) {
  const highlight = () => {
    options.highlight(focusOf(book));
  };
  const selection = book.onSelectionChange(highlight);
  const frame = requestAnimationFrame(() => {
    const { focus } = options;
    if (focus && book.getSheetBySheetId(focus.sheetId)) {
      book.setActiveSheet(focus.sheetId);
      const sheet = book.getActiveSheet();
      sheet.setActiveRange(sheet.getRange(focus.range));
    }
    highlight();
  });
  return () => {
    cancelAnimationFrame(frame);
    selection.dispose();
  };
}

function followEdits(book: FWorkbook, options: EditorOptions) {
  let pending = false;
  function flush() {
    if (!pending) {
      return;
    }
    pending = false;
    options.changed(authored(book));
  }
  function schedule() {
    if (!options.editable || pending) {
      return;
    }
    pending = true;
    queueMicrotask(flush);
  }
  function selected() {
    const tabs = book
      .getSheets()
      .map((sheet) => ({ id: sheet.getSheetId(), name: sheet.getSheetName() }));
    options.selected(book.getActiveSheet().getSheetId(), tabs);
    options.highlight(focusOf(book));
  }
  async function finish() {
    if (book.isCellEditing() && !(await book.endEditingAsync(true))) {
      return false;
    }
    flush();
    return true;
  }
  return { selected, schedule, flush, finish };
}

export function mount(host: HTMLElement, options: EditorOptions): Editor {
  const container = document.createElement("div");
  container.className = "h-full w-full";
  host.append(container);
  const family =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--theme-font")
      .split(",")[0]
      ?.replaceAll('"', "")
      .trim() ?? "Plus Jakarta Sans Variable";
  const darkMode = document.documentElement.classList.contains("dark");
  const { univer, univerAPI: api } = createUniver({
    darkMode,
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: enUS },
    presets: [preset(container, options.editable, family)],
  });
  const book = api.createWorkbook(initial(options.app, options.workbook, family));
  const stopFitting = fitRows(api, book, options.workbook);
  const release = options.editable ? undefined : readOnly(api, book);
  const watch = followEdits(book, options);
  const stopSelection = followSelection(book, options);
  const selected = api.addEvent(api.Event.ActiveSheetChanged, watch.selected);
  const mutations = api.addEvent(api.Event.CommandExecuted, (event) => {
    if (event.type === CommandType.MUTATION && event.id.startsWith("sheet.mutation.")) {
      watch.schedule();
    }
  });
  return {
    focus: () => focusOf(book),
    editing: () => book.isCellEditing(),
    finish: watch.finish,
    select: (id: string) => {
      book.setActiveSheet(id);
    },
    add: (name: string) => {
      const id = `sheet-${crypto.randomUUID()}`;
      book.insertSheet(name, { sheet: sheetData({ id, name, kind: "sheet", cells: {} }, family) });
      watch.selected();
      watch.schedule();
    },
    dark: (on: boolean) => {
      api.toggleDarkMode(on);
    },
    dispose: () => {
      stopSelection();
      stopFitting();
      release?.();
      selected.dispose();
      mutations.dispose();
      watch.flush();
      container.remove();
      // Univer owns a second React root. Let the outer commit finish before unmounting it.
      queueMicrotask(() => {
        univer.dispose();
      });
    },
  };
}
export interface Editor {
  readonly focus: () => Focus | undefined;
  readonly editing: () => boolean;
  readonly finish: () => Promise<boolean>;
  readonly select: (id: string) => void;
  readonly add: (name: string) => void;
  readonly dark: (on: boolean) => void;
  readonly dispose: () => void;
}
