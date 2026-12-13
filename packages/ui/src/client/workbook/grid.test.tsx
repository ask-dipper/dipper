// Keep the editor, menus, React lifecycle and API requests real. The canvas itself
// needs a browser, so supply just its selection, command and header events here.
import {
  rectangle,
  type Workbook,
  type WorkbookOp,
  type WorkbookSaved,
} from "@dipper/core/browser";
import * as sheets from "@univerjs/preset-sheets-core";
import * as presets from "@univerjs/presets";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "bun:test";
import { spyOnGetter, stubGlobal } from "../../../../../scripts/test/stubs.ts";
import { appPageApi } from "../../../test/client/pages/app-page-fixtures.ts";
import { WorkbookPage } from "./page.tsx";
import { ApiError } from "../response.ts";

const tab = { id: "sheet", name: "Forecast" };
const events = {
  RowHeaderPointerDown: "row",
  ColumnHeaderPointerDown: "column",
  BeforeCommandExecute: "command",
  BeforeClipboardPaste: "paste",
  BeforeSheetEditStart: "edit",
  LifeCycleChanged: "ready",
  CommandExecuted: "mutation",
  ActiveSheetChanged: "tab",
};

function handlers() {
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  function on(name: string, notify: (value: unknown) => void) {
    const callbacks = listeners.get(name) ?? new Set();
    callbacks.add(notify);
    listeners.set(name, callbacks);
    return { dispose: () => callbacks.delete(notify) };
  }
  function emit(name: string, payload: object = {}) {
    const event = { ...payload, cancel: false };
    for (const callback of listeners.get(name) ?? []) {
      callback(event);
    }
    return event.cancel;
  }
  return { on, emit };
}

function at(address: string) {
  const box = rectangle(address);
  if (!box) {
    throw new Error("Expected a valid address");
  }
  return {
    startRow: box.start.row,
    endRow: box.end.row,
    startColumn: box.start.column,
    endColumn: box.end.column,
  };
}
function canvas() {
  const { on, emit } = handlers();
  let address = "A1";
  const scroll = vi.fn();
  const editable = vi.fn();
  const editing = vi.fn(() => false);
  const sheet = {
    getSheetId: () => tab.id,
    getSheetName: () => tab.name,
    getSkeleton: () => undefined,
    getSelection: () => ({ getActiveRangeList: () => [{ getRange: () => at(address) }] }),
    getVisibleRange: () => at("F131:P151"),
    refreshCanvas: vi.fn(),
    scrollToCell: scroll,
    getRange: (value: string) => value,
    setActiveRange: (value: string) => {
      address = value;
      emit("selected");
    },
  };
  const book = {
    getSheets: () => [sheet],
    getActiveSheet: () => sheet,
    getId: () => "budget",
    getSheetBySheetId: () => sheet,
    setActiveSheet: vi.fn(),
    setEditable: editable,
    isCellEditing: editing,
    endEditingAsync: async () => Promise.resolve(false),
    onSelectionChange: (notify: () => void) => on("selected", notify),
  };
  const api = {
    syncExecuteCommand: vi.fn(),
    Event: events,
    Enum: { LifecycleStages: { Rendered: 2 } },
    addEvent: on,
    createWorkbook: () => book,
    getCurrentLifecycleStage: () => 2,
    setPermissionDialogVisible: vi.fn(),
    toggleDarkMode: vi.fn(),
  };
  const clearUndoRedo = vi.fn();
  const grid = {
    univer: { dispose: vi.fn(), __getInjector: () => ({ get: () => ({ clearUndoRedo }) }) },
    univerAPI: api,
  };
  return {
    grid,
    clearUndoRedo,
    editable,
    editing,
    scroll,
    emit,
    select: sheet.setActiveRange,
    selection: () => address,
  };
}

let current = canvas();
const command = (id: string, params: unknown) => current.emit("command", { id, params });
const rows = { fromRange: at("A133:AZ134"), toRange: at("A139:AZ140") };

await vi.mock("@univerjs/presets", () => ({
  ...presets,
  createUniver: () => {
    current = canvas();
    return current.grid;
  },
}));
await vi.mock("@univerjs/preset-sheets-core", () => ({
  ...sheets,
  UniverSheetsCorePreset: ({ container }: { container: HTMLElement }) => {
    container.setAttribute("data-testid", "canvas");
  },
}));

beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(920);
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(640);
  stubGlobal(
    "ResizeObserver",
    class {
      readonly notify: () => void;
      constructor(notify: () => void) {
        this.notify = notify;
      }
      observe(target: Element) {
        if (target.parentElement?.getAttribute("role") === "tabpanel") {
          this.notify();
        }
      }
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
});

const edit = () =>
  vi.fn<(app: string, revision: number, ops: WorkbookOp[]) => Promise<WorkbookSaved>>(
    async (_app, revision) =>
      Promise.resolve({
        revision: revision + 1,
        undo: [{ op: "moveLines", axis: "row", sheetId: tab.id, start: 137, count: 2, to: 133 }],
      }),
  );
async function open({ locked = false, editable = true, revision = 2, latest = 1 } = {}) {
  const workbook: Workbook = {
    version: 1,
    revision: 1,
    sheets: [{ ...tab, kind: "sheet", locked, cells: {} }],
  };
  const editWorkbook = edit();
  const api = appPageApi(
    {
      id: "budget",
      title: "Budget",
      layout: [],
      workbook: { ...workbook, revision },
      can: {
        edit: editable,
        setOwner: false,
        setVisibility: false,
        lock: false,
        archive: false,
        restore: false,
      },
    },
    { editWorkbook },
  );
  const read = vi.fn(api.getApp);
  const reopen = vi.fn();
  const { unmount } = render(
    <WorkbookPage
      app="budget"
      title="Budget"
      api={{
        getApp: read,
        editWorkbook,
        getDraft: api.getDraft,
        publishDraft: api.publishDraft,
        discardDraft: api.discardDraft,
        refreshWorkbook: api.refreshWorkbook,
      }}
      workbook={workbook}
      timezone="America/New_York"
      outputs={[]}
      version={undefined}
      latest={latest}
      editable={editable}
      heading="Budget"
      reopen={reopen}
    />,
  );
  const host = await screen.findByTestId("canvas");
  await waitFor(() => {
    expect(screen.queryByText("Opening spreadsheet…")).toBeNull();
  });
  return { host, editWorkbook, reopen, unmount, read };
}
const undoButton = () => screen.queryByRole("button", { name: "Undo sheet change" });

test("dragging rows and undo keep the same canvas, scroll position and revision checks", async () => {
  const { host, editWorkbook, unmount } = await open();
  act(() => {
    current.select("A133:AZ134");
  });
  const previous = current;
  expect(command(sheets.MoveRowsCommand.id, rows)).toBe(true);
  await waitFor(() => {
    expect(undoButton()).not.toBeNull();
  });
  expect(editWorkbook).toHaveBeenCalledWith("budget", 1, [
    { op: "moveLines", axis: "row", sheetId: tab.id, start: 133, count: 2, to: 137 },
  ]);
  expect(host.isConnected).toBe(true);
  expect(current).toBe(previous);
  expect(current.scroll).not.toHaveBeenCalled();
  expect(current.selection()).toBe("A137:AZ138");
  expect(current.clearUndoRedo).toHaveBeenCalledWith("budget");
  // Keyboard undo belongs to an active cell editor or a focused message box first.
  current.editing.mockReturnValue(true);
  fireEvent.keyDown(document, { key: "z", ctrlKey: true });
  current.editing.mockReturnValue(false);
  const prompt = document.createElement("textarea");
  document.body.append(prompt);
  prompt.focus();
  fireEvent.keyDown(prompt, { key: "z", metaKey: true });
  prompt.blur();
  prompt.remove();
  fireEvent.keyDown(document, { key: "z", shiftKey: true, ctrlKey: true });
  expect(editWorkbook).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: "z", ctrlKey: true });
  await waitFor(() => {
    expect(editWorkbook).toHaveBeenCalledTimes(2);
  });
  expect(editWorkbook).toHaveBeenLastCalledWith("budget", 2, [
    { op: "moveLines", axis: "row", sheetId: tab.id, start: 137, count: 2, to: 133 },
  ]);
  await waitFor(() => {
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false");
    expect(undoButton()).toBeNull();
  });
  expect(host.isConnected).toBe(true);
  expect(current).toBe(previous);
  expect(current.selection()).toBe("A133:AZ134");
  expect(previous.grid.univer.dispose).not.toHaveBeenCalled();
  unmount();
  await waitFor(() => {
    expect(previous.grid.univer.dispose).toHaveBeenCalledTimes(1);
  });
  expect(previous.emit("command", { id: sheets.MoveRowsCommand.id, params: rows })).toBe(false);
});

function context(host: HTMLElement, axis: "row" | "column", index: number) {
  fireEvent.pointerDown(host, { button: 2 });
  current.emit(axis, { [axis]: index });
  fireEvent.contextMenu(host, { clientX: 12, clientY: 15 });
}

test("right click keeps the original row selection after a grid hit test and reports a refused edit", async () => {
  const { host, editWorkbook } = await open();
  editWorkbook.mockRejectedValueOnce(new ApiError("Monthly targets need these rows."));
  act(() => {
    current.select("A6:AZ7");
  });
  fireEvent.pointerDown(host, { button: 2 });
  current.emit("row", { row: 6 });
  act(() => {
    current.select("A7:AZ7");
  });
  fireEvent.contextMenu(host, { clientX: 23, clientY: 190 });
  const move = await screen.findByRole("menuitem", { name: "Move down" });
  expect(current.selection()).toBe("A6:AZ7");
  fireEvent.click(move);
  expect(await screen.findByText("Monthly targets need these rows.")).toBeTruthy();
  expect(editWorkbook).toHaveBeenCalledWith("budget", 1, [
    { op: "moveLines", sheetId: tab.id, axis: "row", start: 6, count: 2, to: 7 },
  ]);
  expect(undoButton()).toBeNull();
});

test("the keyboard menu operates on whole columns and ignores a later revision for undo", async () => {
  const { host, editWorkbook } = await open({ revision: 3 });
  act(() => {
    current.select("C1:D1000");
  });
  fireEvent.keyDown(host, { key: "F10", shiftKey: true });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Insert 2 columns right" }));
  await waitFor(() => {
    expect(current.selection()).toBe("E1:F1000");
  });
  expect(editWorkbook).toHaveBeenCalledWith("budget", 1, [
    { op: "insertLines", sheetId: tab.id, axis: "column", start: 5, count: 2 },
  ]);
  expect(undoButton()).toBeNull();
});

test("the toolbar and the column header offer the same single-column actions", async () => {
  const { host, editWorkbook } = await open();
  context(host, "column", 2);
  expect(await screen.findByText("Column C")).toBeTruthy();
  expect(current.selection()).toBe("C1:C1000");
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByRole("menu")).toBeNull();
  });
  fireEvent.click(screen.getByRole("button", { name: "Columns" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move left" }));
  await waitFor(() => {
    expect(editWorkbook).toHaveBeenCalledWith("budget", 1, [
      { op: "moveLines", sheetId: tab.id, axis: "column", start: 3, count: 1, to: 2 },
    ]);
  });
});

test.each([
  { locked: true, editable: true },
  { locked: false, editable: false },
])("read-only cells block typing, paste and header operations for %o", async (options) => {
  const { host, editWorkbook } = await open(options);
  expect(current.editable).toHaveBeenCalledWith(false);
  expect(current.emit("edit")).toBe(true);
  expect(current.emit("paste")).toBe(true);
  expect(command(sheets.MoveRowsCommand.id, rows)).toBe(true);
  act(() => {
    current.select("A133:AZ134");
  });
  context(host, "row", 132);
  fireEvent.keyDown(host, { key: "ContextMenu" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.queryByRole("button", { name: "Rows" })).toBeNull();
  expect(editWorkbook).not.toHaveBeenCalled();
});

test("ignore unrelated commands and invalid header drags and keep the grid if a cell cannot finish", async () => {
  const { host, editWorkbook } = await open();
  fireEvent.contextMenu(host);
  context(host, "column", 52);
  current.editing.mockReturnValue(true);
  context(host, "row", 3);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(command("other", rows)).toBe(false);
  expect(command(sheets.MoveColsCommand.id, {})).toBe(true);
  expect(
    command(sheets.MoveColsCommand.id, { fromRange: at("D1:D1000"), toRange: at("B1:B1000") }),
  ).toBe(true);
  expect(await screen.findByText("Finish editing the current cell first.")).toBeTruthy();
  expect(editWorkbook).not.toHaveBeenCalled();
});

test("while the save is in flight, show the new selection and allow typing without closing the grid", async () => {
  const { host, editWorkbook } = await open();
  const saving = Promise.withResolvers<WorkbookSaved>();
  editWorkbook.mockReturnValueOnce(saving.promise);
  context(host, "row", 5);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move down" }));
  await waitFor(() => {
    expect(current.selection()).toBe("A7:AZ7");
  });
  expect(screen.getByRole("main").hasAttribute("inert")).toBe(false);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByText("Saving…")).toBeTruthy();
  act(() => {
    current.select("B8");
  });
  saving.resolve({
    revision: 2,
    undo: [{ op: "moveLines", sheetId: tab.id, axis: "row", start: 7, count: 1, to: 6 }],
  });
  await screen.findByRole("button", { name: "Undo sheet change" });
  expect(current.selection()).toBe("B8");
  expect(host.isConnected).toBe(true);
  expect(editWorkbook).toHaveBeenCalledTimes(1);
});

test("locking, unlocking and undo update the current grid and its header guards in place", async () => {
  const { host, editWorkbook } = await open();
  const previous = current;
  editWorkbook.mockResolvedValueOnce({
    revision: 2,
    undo: [{ op: "lockSheet", sheetId: tab.id, locked: false }],
  });
  fireEvent.contextMenu(screen.getByRole("tab", { name: "Forecast" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Lock sheet" }));
  await screen.findByRole("button", { name: "Undo sheet change" });
  expect(host.isConnected).toBe(true);
  expect(current).toBe(previous);
  expect(current.emit("edit")).toBe(true);
  expect(current.emit("paste")).toBe(true);
  context(host, "row", 3);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo sheet change" }));
  await waitFor(() => {
    expect(editWorkbook).toHaveBeenCalledTimes(2);
  });
  expect(current).toBe(previous);
  expect(current.emit("edit")).toBe(false);
  expect(current.emit("paste")).toBe(false);
  context(host, "row", 3);
  await screen.findByRole("menu");
});

test("retrying a failed workbook read applies the newer revision without replacing the canvas", async () => {
  const { host, read, reopen, editWorkbook } = await open({ latest: 2 });
  const initial = current;
  act(() => {
    current.select("B7");
  });
  read.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await screen.findByText("Couldn’t load the latest changes.");
  expect(current.selection()).toBe("B7");
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });
  expect(current).toBe(initial);
  expect(host.isConnected).toBe(true);
  expect(current.selection()).toBe("B7");
  expect(read).toHaveBeenCalledTimes(2);
  expect(reopen).not.toHaveBeenCalled();
  expect(editWorkbook).not.toHaveBeenCalled();
});
