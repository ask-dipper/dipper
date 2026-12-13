// This is the only runtime import of the spreadsheet UI. Dashboard pages never load it.
import {
  addressOf,
  definedReference,
  type Workbook,
  type WorkbookSheet,
} from "@dipper/core/browser";
import {
  AddWorksheetMergeCommand,
  CopyCommand,
  CutCommand,
  MoveRowsCommand,
  MoveColsCommand,
  SetBorderBasicCommand,
  SetRangeFontFamilyCommand,
  SetTextRotationCommand,
  SetWorksheetRowAutoHeightMutation,
  UniverSheetsCorePreset,
  type FWorkbook,
  type ISetWorksheetRowAutoHeightMutationParams,
} from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import {
  CommandType,
  LocaleType,
  IUndoRedoService,
  createUniver,
  type IWorkbookData,
} from "@univerjs/presets";
import "@univerjs/preset-sheets-core/lib/index.css";
import { autoRows, readSheet, sheetData } from "./cells.ts";
import { focusLines, repaint } from "./repaint.ts";
import { headerMenus } from "./line-events.ts";
import {
  dragLines,
  readOnly,
  type Move,
  type Focus,
  type LineTarget,
  type SheetTab,
} from "./structure.ts";

export type { Focus } from "./structure.ts";

interface EditorOptions {
  readonly focus: Focus | undefined;
  readonly move: (op: Move) => void;
  readonly menu: (target: LineTarget) => void;
  readonly highlight: (focus: Focus | undefined) => void;
  readonly app: string;
  readonly workbook: Workbook;
  readonly recheck: (() => Promise<boolean>) | undefined;
  readonly editable: boolean;
  readonly changed: (sheets: WorkbookSheet[]) => void;
  readonly selected: (id: string, tabs: SheetTab[]) => void;
}

function themeValue(token: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
}

function initial(app: string, workbook: Workbook, family: string): Partial<IWorkbookData> {
  const readOnlyFill = themeValue("--theme-workbook-source");
  return {
    id: app,
    name: app,
    sheetOrder: workbook.sheets.map((s) => s.id),
    sheets: Object.fromEntries(
      workbook.sheets.map((sheet) => [sheet.id, sheetData(sheet, family, readOnlyFill)]),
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
function permissions(
  api: ReturnType<typeof createUniver>["univerAPI"],
  book: FWorkbook,
  options: EditorOptions,
) {
  const locked = new Set(options.workbook.sheets.filter(readOnly).map((s) => s.id));
  if (options.editable && locked.size === 0) {
    return () => undefined;
  }
  api.setPermissionDialogVisible(false);
  function editable() {
    return options.editable && !locked.has(book.getActiveSheet().getSheetId());
  }
  const sync = () => {
    book.setEditable(editable());
  };
  const cancel = (event: { cancel?: boolean }) => {
    if (!editable()) {
      event.cancel = true;
    }
  };
  sync();
  const guards = [
    api.addEvent(api.Event.LifeCycleChanged, sync),
    api.addEvent(api.Event.ActiveSheetChanged, sync),
    api.addEvent(api.Event.BeforeSheetEditStart, cancel),
    api.addEvent(api.Event.BeforeClipboardPaste, cancel),
  ];
  return () => {
    for (const guard of guards) {
      guard.dispose();
    }
  };
}

/** Pause a grid copy until this reader can still open every source. Replaying the original
 * command preserves the spreadsheet's clipboard formats and relative formulas. */
function guardClipboard(
  api: ReturnType<typeof createUniver>["univerAPI"],
  book: FWorkbook,
  options: EditorOptions,
) {
  const { recheck } = options;
  if (!recheck) {
    return () => undefined;
  }
  let live = true;
  let allowed = false;
  const before = api.addEvent(api.Event.BeforeCommandExecute, (event) => {
    const { id } = event;
    if (allowed || !(id === CopyCommand.id || id === CutCommand.id)) {
      return;
    }
    event.cancel = true;
    const selection = focusOf(book);
    void recheck().then(async (ok) => {
      const current = live ? focusOf(book) : undefined;
      if (
        !ok ||
        !live ||
        !selection ||
        current?.sheetId !== selection.sheetId ||
        current.range !== selection.range
      ) {
        return;
      }
      allowed = true;
      try {
        await api.executeCommand(id);
      } finally {
        allowed = false;
      }
    });
  });
  return () => {
    live = false;
    before.dispose();
  };
}

// A header drag must go through the same structural edit as the row menu.
// Letting the grid mutate first would save the result as plain cell edits and
// leave workbook ranges, draft coordinates and references behind.
function guardMoves(
  api: ReturnType<typeof createUniver>["univerAPI"],
  book: FWorkbook,
  options: EditorOptions,
) {
  const locked = new Set(options.workbook.sheets.filter(readOnly).map((s) => s.id));
  return api.addEvent(api.Event.BeforeCommandExecute, (event) => {
    if (event.id !== MoveRowsCommand.id && event.id !== MoveColsCommand.id) {
      return;
    }
    event.cancel = true;
    const sheet = book.getActiveSheet().getSheetId();
    if (!options.editable || locked.has(sheet)) {
      return;
    }
    const axis = event.id === MoveRowsCommand.id ? "row" : "column";
    const op = dragLines(sheet, axis, event.params);
    if (op) {
      options.move(op);
    }
  });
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
  return {
    update(sheet: WorkbookSheet) {
      remaining.set(sheet.id, sheet);
      schedule();
    },
    dispose() {
      active.dispose();
      ready.dispose();
      cancelAnimationFrame(frame);
    },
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

function rememberFocus(book: FWorkbook): Focus | undefined {
  const focus = focusOf(book);
  const visible = book.getActiveSheet().getVisibleRange();
  if (!focus || !visible) {
    return focus;
  }
  const { startRow, endRow, startColumn, endColumn } = visible;
  return { ...focus, view: { startRow, endRow, startColumn, endColumn } };
}

function followSelection(
  api: ReturnType<typeof createUniver>["univerAPI"],
  book: FWorkbook,
  options: EditorOptions,
) {
  const highlight = () => {
    options.highlight(focusOf(book));
  };
  const selection = book.onSelectionChange(highlight);
  function restore() {
    const { focus } = options;
    if (focus && book.getSheetBySheetId(focus.sheetId)) {
      book.setActiveSheet(focus.sheetId);
      const sheet = book.getActiveSheet();
      sheet.setActiveRange(sheet.getRange(focus.range));
      if (focus.view) {
        sheet.scrollToCell(focus.view.startRow, focus.view.startColumn);
      }
    }
    highlight();
  }
  // The scroll controller is registered when Univer renders the first canvas.
  // One frame from mount can be too early on a large workbook.
  let frame: number | undefined;
  function schedule() {
    if (
      frame === undefined &&
      api.getCurrentLifecycleStage() >= api.Enum.LifecycleStages.Rendered
    ) {
      frame = requestAnimationFrame(restore);
    }
  }
  const ready = api.addEvent(api.Event.LifeCycleChanged, schedule);
  schedule();
  return () => {
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
    }
    ready.dispose();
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
  const original = new Map(options.workbook.sheets.map((s) => [s.id, s]));
  function selected() {
    const tabs = book.getSheets().map((sheet) => {
      const id = sheet.getSheetId();
      const tab = original.get(id);
      return {
        id,
        name: sheet.getSheetName(),
        kind: tab?.kind ?? "sheet",
        locked: tab?.kind === "sheet" && tab.locked === true,
      };
    });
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

function addNames(
  api: ReturnType<typeof createUniver>["univerAPI"],
  book: FWorkbook,
  workbook: Workbook,
) {
  let names = workbook.ranges ?? [];
  for (const item of names) {
    const sheet = book.getSheetBySheetId(item.sheetId);
    if (sheet) {
      book.insertDefinedName(item.name, definedReference(sheet.getSheetName(), item.range));
    }
  }
  // Only the active tab has a canvas. Repaint a subtle boundary when that canvas changes.
  const marks: { dispose: () => void }[] = [];
  const clear = () => {
    for (const mark of marks.splice(0)) {
      mark.dispose();
    }
  };
  function draw() {
    clear();
    const stroke = themeValue("--theme-series-4");
    const sheet = book.getActiveSheet();
    for (const item of names) {
      if (!item.protected || item.sheetId !== sheet.getSheetId()) {
        continue;
      }
      marks.push(
        sheet.getRange(item.range).highlight({
          stroke,
          strokeWidth: 1.25,
          fill: "transparent",
          widgetSize: 0,
        }),
      );
    }
  }
  let frame = requestAnimationFrame(draw);
  const changed = api.addEvent(api.Event.ActiveSheetChanged, () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });
  return {
    update(next: Workbook) {
      names = next.ranges ?? [];
      draw();
    },
    dispose() {
      cancelAnimationFrame(frame);
      changed.dispose();
      clear();
    },
  };
}

function select(book: FWorkbook, id: string, range?: string) {
  book.setActiveSheet(id);
  if (range !== undefined) {
    const sheet = book.getActiveSheet();
    const target = sheet.getRange(range);
    sheet.setActiveRange(target);
    const { startRow, startColumn } = target.getRange();
    sheet.scrollToCell(startRow, startColumn);
  }
}

function brandFamily() {
  return (
    themeValue("--theme-font").split(",")[0]?.replaceAll('"', "").trim() ??
    "Plus Jakarta Sans Variable"
  );
}

function createGrid(host: HTMLElement, options: EditorOptions) {
  const container = document.createElement("div");
  container.className = "h-full w-full";
  host.append(container);
  const family = brandFamily();
  const darkMode = document.documentElement.classList.contains("dark");
  const { univer, univerAPI: api } = createUniver({
    darkMode,
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: enUS },
    presets: [preset(container, options.editable, family)],
  });
  const book = api.createWorkbook(initial(options.app, options.workbook, family));
  return { container, family, univer, api, book };
}

// Native mutations are synchronous, including updates to formulas on other
// tabs. Ignore just this paint, then resume watching the very next keystroke.
function layoutChanges(
  grid: ReturnType<typeof createGrid>,
  options: EditorOptions,
  schedule: () => void,
) {
  const { api, book, univer } = grid;
  const names = addNames(api, book, options.workbook);
  const fit = fitRows(api, book, options.workbook);
  let repainting = false;
  let live = true;
  const mutations = api.addEvent(api.Event.CommandExecuted, (event) => {
    if (
      !repainting &&
      event.type === CommandType.MUTATION &&
      event.id.startsWith("sheet.mutation.")
    ) {
      schedule();
    }
  });
  function apply(before: Workbook, after: Workbook, target: Focus | undefined) {
    if (!live) {
      return;
    }
    repainting = true;
    try {
      repaint(api, book, before, after);
      focusLines(book, target);
      names.update(after);
      const active = after.sheets.find((sheet) => sheet.id === book.getActiveSheet().getSheetId());
      if (active) {
        fit.update(active);
      }
      // Native history still points at the old coordinates. Dipper keeps
      // the inverse of the entire move, including dependent references.
      univer.__getInjector().get(IUndoRedoService).clearUndoRedo(book.getId());
      options.highlight(focusOf(book));
    } finally {
      repainting = false;
    }
  }
  return {
    preview(before: Workbook, after: Workbook, target: Focus | undefined) {
      const origin = rememberFocus(book);
      const restore = () => {
        apply(after, before, origin);
      };
      try {
        apply(before, after, target);
      } catch (error) {
        restore();
        throw error;
      }
      return restore;
    },
    dispose() {
      live = false;
      names.dispose();
      fit.dispose();
      mutations.dispose();
    },
  };
}

export function mount(host: HTMLElement, options: EditorOptions): Editor {
  const grid = createGrid(host, options);
  const { container, family, univer, api, book } = grid;
  const releaseHeaders = options.editable
    ? headerMenus({
        api,
        container,
        book,
        workbook: options.workbook,
        focus: () => focusOf(book),
        open: options.menu,
      })
    : undefined;
  const release = permissions(api, book, options);
  const moves = guardMoves(api, book, options);
  const releaseClipboard = guardClipboard(api, book, options);
  const watch = followEdits(book, options);
  const stopSelection = followSelection(api, book, options);
  const selected = api.addEvent(api.Event.ActiveSheetChanged, watch.selected);
  const layout = layoutChanges(grid, options, watch.schedule);
  return {
    focus: () => rememberFocus(book),
    preview: (before, after, target) => layout.preview(before, after, target),
    editing: () => book.isCellEditing(),
    finish: watch.finish,
    select: (id, range) => {
      select(book, id, range);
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
      releaseHeaders?.();
      layout.dispose();
      moves.dispose();
      releaseClipboard();
      stopSelection();
      release();
      selected.dispose();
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
  readonly preview: (before: Workbook, after: Workbook, target: Focus | undefined) => () => void;
  readonly focus: () => Focus | undefined;
  readonly editing: () => boolean;
  readonly finish: () => Promise<boolean>;
  readonly select: (id: string, range?: string) => void;
  readonly add: (name: string) => void;
  readonly dark: (on: boolean) => void;
  readonly dispose: () => void;
}
