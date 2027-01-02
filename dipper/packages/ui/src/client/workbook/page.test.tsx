import type { OpenedApp, Workbook, WorkbookSaved, WorkbookSheet } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { draftView, fakeApi, liveApp } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import { OpenAppProvider, openAppStore } from "../data/open-app.ts";
import type { Editor, mount } from "./editor.ts";
import { navigate } from "../navigation/router.tsx";
import { ApiError } from "../response.ts";
import { WorkbookPage } from "./page.tsx";
import type { Move } from "./structure.ts";

// happy-dom has no layout. Give the grid room to mount and replace only the canvas editor.
class GridSize extends ResizeObserver {
  readonly #changed: ResizeObserverCallback;

  constructor(changed: ResizeObserverCallback) {
    super(changed);
    this.#changed = changed;
  }

  override observe(target: Element) {
    if (target.parentElement?.getAttribute("role") === "tabpanel") {
      Object.defineProperties(target, {
        clientWidth: { value: 800 },
        clientHeight: { value: 400 },
      });
      this.#changed([], this);
    }
  }
}

const observer = window.ResizeObserver;
beforeEach(() => {
  window.ResizeObserver = GridSize;
});
afterEach(() => {
  window.ResizeObserver = observer;
});
const mountGrid = vi.fn<typeof mount>();
await vi.mock("./editor.ts", () => ({ mount: mountGrid }));

const start: Workbook = {
  revision: 3,
  version: 1,
  sheets: [{ id: "data", name: "Data", kind: "sheet", cells: { A1: { value: 10 } } }],
};
const orders: WorkbookSheet = {
  id: "orders",
  kind: "warehouse",
  name: "Orders",
  source: { layout: "flat", dataset: { measures: ["orders.count"] } },
  placement: {
    preview: "0".repeat(64),
    refreshedAt: "2026-01-04T00:00:00Z",
    rows: [],
    columns: [],
  },
  cells: { A1: { value: 100 } },
};
const loaded: Workbook = { ...start, sheets: [...start.sheets, orders] };
const cell = { sheetId: "data", name: "Data", range: "A1" };
const app = (workbook: Workbook) =>
  liveApp({ id: "sales", title: "Sales", layout: [], workbook }, { edit: true });
const draft = { version: 1, changes: 1, published: true, updatedAt: "2026-01-04T00:00:00Z" };

function deferred<T>() {
  const { promise, resolve } = Promise.withResolvers<T>();
  const answer = async (value: T) =>
    act(async () => {
      resolve(value);
      await promise;
    });
  return { promise, answer };
}

async function open(workbook = start, commands: Partial<Api> = {}) {
  const preview = vi.fn<Editor["preview"]>(() => () => undefined);
  const editing = vi.fn(() => false);
  const focus = vi.fn(() => cell);
  const finish = vi.fn(async () => Promise.resolve(true));
  mountGrid.mockImplementationOnce((_, { highlight }) => {
    highlight(cell);
    return {
      preview,
      editing,
      focus,
      finish,
      dark: vi.fn(),
      add: vi.fn(),
      dispose: vi.fn(),
      select: vi.fn(),
    };
  });
  const getApp = vi.fn<Api["getApp"]>();
  const editWorkbook = vi.fn<Api["editWorkbook"]>();
  const api = fakeApi({ getApp, editWorkbook, ...commands });
  const current = openAppStore();
  const page = (latest: number) => (
    <OpenAppProvider value={current}>
      <WorkbookPage
        app="sales"
        title="Sales"
        heading={null}
        api={api}
        editable
        workbook={workbook}
        latest={latest}
        version={undefined}
        outputs={[]}
        reopen={vi.fn()}
        timezone="America/New_York"
      />
    </OpenAppProvider>
  );
  const { rerender } = render(page(workbook.revision));
  await screen.findByRole("button", { name: "Add sheet" });
  const grid = mountGrid.mock.calls.at(-1)?.[1];
  if (!grid) {
    throw new Error("The spreadsheet didn't open.");
  }
  const refresh = () => {
    const read = deferred<OpenedApp>();
    getApp.mockReturnValueOnce(read.promise);
    current.get()?.workbook?.refresh();
    expect(getApp).toHaveBeenCalledWith("sales");
    return read.answer;
  };
  const selection = () => current.get()?.workbook?.selection;
  const latest = (revision: number) => {
    rerender(page(revision));
  };
  return {
    grid,
    preview,
    focus,
    finish,
    editing,
    getApp,
    editWorkbook,
    selection,
    refresh,
    latest,
  };
}

it("uses the working draft when the published workbook has an earlier revision", async () => {
  const working = { ...start, revision: 4 };
  const { refresh, preview } = await open(start, {
    getDraft: async () => Promise.resolve(draftView(app(working))),
  });
  await refresh()({ ...app(start), draft });
  expect(preview).toHaveBeenCalledWith(start, working, cell);
  expect(screen.getByRole("button", { name: "Review draft" })).toBeDefined();
});

it("updates changed source data even at the same revision and skips an unchanged read", async () => {
  const updated = {
    ...start,
    sheets: [...start.sheets, { ...orders, cells: { A1: { value: 120 } } }],
  };
  const { refresh, preview } = await open(loaded);
  await refresh()(app(loaded));
  expect(preview).not.toHaveBeenCalled();
  await refresh()(app(updated));
  expect(preview).toHaveBeenCalledWith(loaded, updated, cell);
});

it("says over another tab that a warehouse tab left rows out", async () => {
  const cut = "Shows the first 999 of 1,200 rows, all that fit.";
  const status = { loadedAt: "2026-01-04T00:00:00Z", truncated: true, cut, canSnapshot: false };
  await open({ ...start, sheets: [...start.sheets, { ...orders, status }] });
  expect(screen.getByText(`Orders · ${cut}`)).toBeDefined();
});

it.each(["pending", "saved"])("ignores a read started before a local edit (%s)", async (state) => {
  const { refresh, preview, grid, editWorkbook, selection } = await open();
  const reply = refresh();
  const save = deferred<WorkbookSaved>();
  editWorkbook.mockReturnValueOnce(save.promise);
  act(() => {
    grid.changed([{ id: "data", name: "Data", kind: "sheet", cells: { A1: { value: 20 } } }]);
  });
  expect(selection()?.pending).toBe(true);
  if (state === "saved") {
    await save.answer({ revision: 4, undo: [] });
  }
  await reply(app({ ...start, revision: 5 }));
  expect(preview).not.toHaveBeenCalled();
  if (state === "pending") {
    await save.answer({ revision: 4, undo: [] });
  }
  expect(selection()).toEqual({ ...cell, revision: 4 });
});

const move: Move = { op: "moveLines", sheetId: "data", axis: "row", start: 1, count: 1, to: 2 };
const inverse: Move = { ...move, start: 2, to: 1 };
const moved: Workbook = {
  ...start,
  revision: 4,
  sheets: [{ id: "data", name: "Data", kind: "sheet", cells: { A2: { value: 10 } } }],
};
const undo = () => screen.queryByRole("button", { name: "Undo sheet change" });

async function movedRow() {
  const page = await open();
  const read = deferred<OpenedApp>();
  page.getApp.mockReturnValueOnce(read.promise);
  page.editWorkbook.mockResolvedValueOnce({ revision: 4, undo: [inverse] });
  page.grid.move(move);
  await waitFor(() => {
    expect(page.getApp).toHaveBeenCalledWith("sales");
  });
  expect(undo()).toBeNull();
  return { ...page, verify: read.answer };
}

it("offers structural undo after the server confirms the revision without repainting", async () => {
  const { verify, preview, editWorkbook } = await movedRow();
  await verify(app(moved));
  expect(preview).toHaveBeenCalledTimes(1);
  editWorkbook.mockResolvedValueOnce({ revision: 5, undo: [move] });
  fireEvent.click(screen.getByRole("button", { name: "Undo sheet change" }));
  await waitFor(() => {
    expect(editWorkbook).toHaveBeenLastCalledWith("sales", 4, [inverse]);
  });
  expect(preview).toHaveBeenLastCalledWith(moved, start, cell);
  expect(undo()).toBeNull();
});

it("withholds undo when the server has moved on since the structural edit", async () => {
  const { verify, preview } = await movedRow();
  await verify(app({ ...moved, revision: 5 }));
  expect(undo()).toBeNull();
  expect(preview).toHaveBeenCalledTimes(1);
});

it("keeps the working revision if a draft disappears during reload and accepts a confirmed discard", async () => {
  const { latest, getApp, preview, selection } = await open();
  latest(4);
  const published: Workbook = {
    ...start,
    revision: 2,
    sheets: [{ id: "data", name: "Data", kind: "sheet", cells: { A1: { value: 5 } } }],
  };
  const first = deferred<OpenedApp>();
  getApp.mockReturnValueOnce(first.promise);
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  // The draft is already gone by the time draft.get looks for it.
  await first.answer({ ...app(published), draft });
  expect(selection()?.revision).toBe(3);
  expect(preview).not.toHaveBeenCalled();
  expect(screen.getByText("Couldn’t load the latest changes.")).toBeDefined();

  const discarded = { ...published, revision: 4 };
  getApp.mockResolvedValueOnce(app(discarded));
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await waitFor(() => {
    expect(selection()?.revision).toBe(4);
  });
  expect(preview).toHaveBeenCalledWith(start, discarded, cell);
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
});

/** Comes back to the tab, and waits until the page has read the spreadsheet `reads` times. */
async function comeBack(getApp: Api["getApp"], reads: number) {
  fireEvent.focus(window);
  await waitFor(() => {
    expect(getApp).toHaveBeenCalledTimes(reads);
  });
  await act(async () => Promise.resolve());
}
const gone = () => screen.queryByText("Spreadsheet unavailable");

it("keeps a published spreadsheet open while its draft uses other data", async () => {
  const { getApp } = await open(loaded, {
    getDraft: async () => Promise.resolve(draftView(app(start))),
  });
  getApp.mockResolvedValueOnce({ ...app(loaded), draft });
  await comeBack(getApp, 1);
  expect(gone()).toBeNull();
});

it("reads the published spreadsheet again when its draft goes during the check", async () => {
  const getDraft = async () => Promise.reject(new ApiError("No draft.", { code: "not_found" }));
  const { getApp } = await open(loaded, { getDraft });
  getApp.mockResolvedValueOnce({ ...app(start), draft }).mockResolvedValueOnce(app(loaded));
  await comeBack(getApp, 2);
  expect(gone()).toBeNull();

  // A draft it no longer matches anywhere still takes the grid away.
  getApp.mockResolvedValueOnce({ ...app(start), draft }).mockResolvedValueOnce(app(start));
  await comeBack(getApp, 4);
  expect(gone()).not.toBeNull();
});

it.each([
  ["invalid_file", false],
  ["upstream", false],
  ["restricted", true],
  ["unauthorized", true],
])("takes the grid away only when access is lost (%s)", async (code, lost) => {
  const { getApp } = await open(loaded);
  getApp.mockRejectedValueOnce(new ApiError("No.", { code }));
  await comeBack(getApp, 1);
  expect(gone() !== null).toBe(lost);
});

it("says to finish a cell before leaving, without calling the spreadsheet unsaved", async () => {
  const { finish } = await open();
  finish.mockResolvedValueOnce(false);
  const before = window.location.href;
  await act(async () => {
    navigate("/apps");
    await Promise.resolve();
  });
  expect(await screen.findByText("Finish editing the current cell before leaving.")).toBeDefined();
  expect(window.location.href).toBe(before);
  expect(screen.queryByText("Not saved")).toBeNull();
});

it("names an editable copy after the ones already there", async () => {
  const status = { loadedAt: "2026-01-04T00:00:00Z", truncated: false, canSnapshot: true };
  await open({
    ...start,
    sheets: [
      { ...orders, status },
      { id: "copy", name: "Orders copy", kind: "sheet", cells: {} },
    ],
  });
  fireEvent.click(screen.getByRole("button", { name: "Make editable copy" }));
  expect(screen.getByLabelText<HTMLInputElement>("Sheet name").value).toBe("Orders copy 2");
});

it("leaves Alt with an arrow on a sheet's tab to the browser, which goes back with it", async () => {
  await open(loaded);
  const tab = screen.getByRole("tab", { name: "Data" });
  expect(fireEvent.keyDown(tab, { key: "ArrowRight", altKey: true })).toBe(true);
  expect(tab.getAttribute("aria-selected")).toBe("true");
  expect(fireEvent.keyDown(tab, { key: "ArrowRight" })).toBe(false);
});
