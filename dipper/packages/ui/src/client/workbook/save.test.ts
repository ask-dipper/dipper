import { expect, test, vi } from "bun:test";
import { WorkbookOps } from "@dipper/core/browser";
import type { Workbook, WorkbookSheet, WorkbookSaved, WorkbookOp } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { ApiError } from "../api.ts";
import { workbookWriter, changes, type SaveState } from "./save.ts";

const first: WorkbookSheet = {
  name: "Sheet1",
  kind: "sheet",
  id: "sheet-1",
  cells: { A1: { value: 10 }, B2: { text: "a" } },
};
const second: WorkbookSheet = {
  name: "Plan",
  kind: "sheet",
  id: "plan",
  cells: { A1: { formula: "=Sheet1!A1*2", bold: true } },
};
const start: Workbook = { sheets: [first], version: 1, revision: 5 };
const added: WorkbookOp = { op: "addSheet", sheetId: "plan", name: "Plan" };
const filled: WorkbookOp = { op: "setCells", sheetId: "plan", cells: second.cells };

test("saves only replaced and cleared cells, and includes the contents of added sheets", () => {
  const after = { ...first, cells: { A1: { value: 10 }, A2: { value: 0 } } };
  expect(changes([first], [after, second])).toEqual([
    { op: "setCells", sheetId: "sheet-1", cells: { A2: { value: 0 }, B2: null } },
    added,
    filled,
  ]);
  expect(changes([first, second], [first])).toEqual([
    { op: "setCells", sheetId: "plan", cells: { A1: null } },
    { op: "removeSheet", sheetId: "plan" },
  ]);
  expect(changes([first], [structuredClone(first)])).toEqual([]);
});

test("serializes saves and keeps typing and undo while the earlier revision is in flight", async () => {
  const pending = Promise.withResolvers<WorkbookSaved>();
  const send = vi.fn(async () => pending.promise).mockResolvedValueOnce({ revision: 6, undo: [] });
  const history: SaveState[] = [];
  const writer = workbookWriter(start, send, (state) => history.push(state));
  writer.change([first, second]);
  writer.change([first]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(writer.pending()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(send).toHaveBeenNthCalledWith(1, 5, [added, filled]);
  expect(send).toHaveBeenNthCalledWith(2, 6, changes([first, second], [first]));
  pending.resolve({ revision: 7, undo: [] });
  await writer.flush();
  expect(writer.pending()).toBe(false);
  expect(writer.snapshot()).toEqual({ ...start, revision: 7 });
  expect(history.at(-1)).toEqual({ status: "saved" });
});

test("opening and recalculating never commits a normalized color or default emphasis", async () => {
  const authored = {
    ...first,
    cells: { A1: { value: false, color: "#AABBCC", bold: false }, B1: { italic: false } },
  };
  const send = vi.fn(async () => Promise.resolve({ revision: 6, undo: [] }));
  const writer = workbookWriter({ ...start, sheets: [authored] }, send, vi.fn());
  const opened = { ...first, cells: { A1: { value: false, color: "#aabbcc" } } };
  writer.change([opened]);
  await writer.flush();
  expect(send).not.toHaveBeenCalled();
  writer.change([{ ...first, cells: { ...opened.cells, B2: { value: 12 } } }]);
  await writer.flush();
  expect(send).toHaveBeenCalledWith(5, [
    { op: "setCells", sheetId: first.id, cells: { B2: { value: 12 } } },
  ]);
  expect(writer.snapshot().sheets[0]?.cells["B2"]).toEqual({ value: 12 });
});

test("a stale edit stops the queue and never silently retries against another version", async () => {
  const send = vi.fn(async () =>
    Promise.reject(new ApiError("Changed elsewhere.", { code: "conflict" })),
  );
  const history: SaveState[] = [];
  const writer = workbookWriter(start, send, (state) => history.push(state));
  writer.change([first, second]);
  await writer.flush();
  writer.change([first, { ...second, cells: { A1: { value: 99 } } }]);
  writer.retry();
  expect(writer.pending()).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(history.at(-1)).toMatchObject({
    status: "failed",
    retry: false,
    message: "Changed elsewhere.",
  });
});

test("a failed connection keeps the unsaved delta for a manual retry at the same revision", async () => {
  const send = vi
    .fn(async () => Promise.resolve({ revision: 6, undo: [] }))
    .mockRejectedValueOnce(new ApiError("Offline"));
  const writer = workbookWriter(start, send, vi.fn());
  writer.change([first, second]);
  await writer.flush();
  writer.retry();
  await writer.flush();
  expect(send).toHaveBeenNthCalledWith(2, 5, [added, filled]);
  expect(writer.pending()).toBe(false);
});

test("resizing and resetting dimensions are ordinary changes, including on a new sheet", () => {
  const sizes = { columns: { D: 215 }, rows: { 8: 50 } };
  const resized = { ...second, sizes };
  const resize: WorkbookOp = { op: "setSizes", sheetId: second.id, sizes };
  expect(changes([first], [first, resized])).toEqual([added, filled, resize]);
  expect(changes([first, resized], [first, second])).toEqual([{ ...resize, sizes: null }]);
});

function block(count: number, offset = 0) {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      String.fromCodePoint(65 + offset + Math.floor(i / 1000)) + String((i % 1000) + 1),
      { value: i },
    ]),
  );
}

test("moving 3,000 cells can clear and fill 6,000 addresses in one valid edit", () => {
  const ops = changes([{ ...first, cells: block(3000) }], [{ ...first, cells: block(3000, 4) }]);
  expect(Value.Check(WorkbookOps, ops)).toBe(true);
  const entries = ops.flatMap((op) => (op.op === "setCells" ? Object.entries(op.cells) : []));
  expect(entries).toHaveLength(6000);
  expect(Object.fromEntries(entries)).toMatchObject({
    A1: null,
    C1000: null,
    E1: { value: 0 },
    G1000: { value: 2999 },
  });
});

test("a paste over the cell limit can be undone before retrying without sending the oversize change", async () => {
  const send = vi.fn(async () => Promise.resolve({ revision: 6, undo: [] }));
  const history: SaveState[] = [];
  const writer = workbookWriter(start, send, (state) => history.push(state));
  const cells = block(5001);
  writer.change([{ ...first, cells }]);
  await writer.flush();
  expect(history.at(-1)).toMatchObject({
    status: "failed",
    retry: true,
    message:
      "Up to 5,000 cells can have content or formatting. Undo the change or clear some cells, then retry.",
  });
  writer.change([first]);
  writer.retry();
  await writer.flush();
  expect(writer.pending()).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

test("keeps a later independent gesture separate from a mixed paste and retains range identity", async () => {
  const deferred = Promise.withResolvers<WorkbookSaved>();
  const send = vi
    .fn(async (): Promise<WorkbookSaved> => Promise.resolve({ revision: 8, undo: [] }))
    .mockReturnValueOnce(deferred.promise);
  const range = { id: "total", name: "total", sheetId: first.id, range: "A1", protected: true };
  const writer = workbookWriter({ ...start, ranges: [range] }, send, vi.fn());
  const edit = (cells: WorkbookSheet["cells"]) => {
    writer.change([{ ...first, cells: { ...first.cells, ...cells } }]);
  };
  const one = { C1: { value: 1 } };
  const paste = { ...one, A1: { value: 3 }, B1: { text: "paste" } };
  edit(one);
  edit(paste);
  edit({ ...paste, E7: { text: "scratch" } });
  deferred.resolve({ revision: 6, undo: [] });
  await writer.flush();
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenLastCalledWith(8, [
    { op: "setCells", sheetId: first.id, cells: { E7: { text: "scratch" } } },
  ]);
  expect(writer.snapshot().ranges).toEqual([range]);
});

test("source cells are never part of an editable grid delta even after the next keystroke", async () => {
  const orders: WorkbookSheet = {
    ...first,
    kind: "warehouse",
    source: { layout: "flat", dataset: { measures: ["orders.count"] } },
    placement: {
      preview: "0".repeat(64),
      refreshedAt: "2026-01-04T00:00:00Z",
      rows: [],
      columns: [],
    },
  };
  const send = vi.fn(async () => Promise.resolve({ revision: 6, undo: [] }));
  const writer = workbookWriter({ ...start, sheets: [orders, second] }, send, vi.fn());
  writer.change([{ ...first, cells: { A1: { value: 999 } } }, second]);
  await writer.flush();
  writer.change([{ ...first, cells: { A1: { value: 1000 } } }, second]);
  await writer.flush();
  expect(send).not.toHaveBeenCalled();
  expect(writer.snapshot().sheets[0]).toEqual(orders);
});

test("a grid snapshot cannot overwrite a locked tab or strip its lock when another tab saves", async () => {
  const locked: WorkbookSheet = {
    id: first.id,
    name: first.name,
    kind: "sheet",
    locked: true,
    cells: first.cells,
  };
  const send = vi.fn(async () => Promise.resolve({ revision: 6, undo: [] }));
  const writer = workbookWriter({ ...start, sheets: [locked, second] }, send, vi.fn());
  writer.change([
    { ...first, cells: {} },
    { ...second, cells: { A1: { value: 55 } } },
  ]);
  await writer.flush();
  expect(send).toHaveBeenCalledWith(5, [
    { op: "setCells", sheetId: "plan", cells: { A1: { value: 55 } } },
  ]);
  expect(writer.snapshot().sheets[0]).toEqual(locked);
});

const shifted = { ...first, cells: { A2: { value: 10 }, B3: { text: "a" } } };
const arranged: Workbook = {
  ...start,
  sheets: [shifted],
  ranges: [{ id: "income", sheetId: first.id, range: "A2", name: "income", protected: true }],
};
const insert: WorkbookOp = {
  op: "insertLines",
  sheetId: first.id,
  start: 1,
  count: 1,
  axis: "row",
};
const note = { ...shifted, cells: { ...shifted.cells, C5: { text: "Notes" } } };

test("a line edit is visible before it saves and a keystroke waits to send only the new cell", async () => {
  const pending = Promise.withResolvers<WorkbookSaved>();
  const send = vi
    .fn(async (): Promise<WorkbookSaved> => Promise.resolve({ revision: 8, undo: [] }))
    .mockReturnValueOnce(pending.promise);
  const saved = vi.fn();
  const writer = workbookWriter(start, send, vi.fn());
  writer.structure(arranged, { ops: [insert], saved, restore: vi.fn() });
  expect(writer.snapshot()).toEqual(arranged);
  expect(writer.pending()).toBe(true);
  writer.change([shifted]);
  writer.change([note]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(5, [insert]);
  pending.resolve({ revision: 7, undo: [] });
  await writer.flush();
  expect(saved).toHaveBeenCalledWith({ revision: 7, undo: [] });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(7, [
    { op: "setCells", sheetId: first.id, cells: { C5: { text: "Notes" } } },
  ]);
  expect(writer.snapshot()).toEqual({ ...arranged, sheets: [note], revision: 8 });
});

test("a refusal restores the previous layout and revision before the next keystroke", async () => {
  const problem = new ApiError("This move splits an output.", { code: "invalid_input" });
  const send = vi
    .fn(async () => Promise.resolve({ revision: 6, undo: [] }))
    .mockRejectedValueOnce(problem);
  const restore = vi.fn(() => true);
  const writer = workbookWriter(start, send, vi.fn());
  writer.structure(arranged, { ops: [insert], saved: vi.fn(), restore });
  await writer.flush();
  expect(restore).toHaveBeenCalledWith(problem);
  expect(writer.snapshot()).toEqual(start);
  expect(writer.pending()).toBe(false);
  writer.change([first, second]);
  await writer.flush();
  expect(send).toHaveBeenLastCalledWith(5, [added, filled]);
});

test("never drop subsequent typing or replay a failed move as raw cells", async () => {
  const send = vi
    .fn(async () => Promise.resolve({ revision: 6, undo: [] }))
    .mockRejectedValueOnce(new ApiError("Offline"));
  const restore = vi.fn(() => true);
  const writer = workbookWriter(start, send, vi.fn());
  writer.structure(arranged, { ops: [insert], saved: vi.fn(), restore });
  writer.change([note]);
  await writer.flush();
  expect(writer.pending()).toBe(true);
  expect(restore).not.toHaveBeenCalled();
  expect(writer.snapshot().sheets).toEqual([note]);
  writer.retry();
  await writer.flush();
  expect(send).toHaveBeenNthCalledWith(2, 5, [insert]);
  expect(send).toHaveBeenNthCalledWith(3, 6, [
    { op: "setCells", sheetId: first.id, cells: { C5: { text: "Notes" } } },
  ]);
});
