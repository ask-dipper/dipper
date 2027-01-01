import { expect, test, vi } from "bun:test";
import type { Workbook, WorkbookSheet, WorkbookSaved, WorkbookOp } from "@dipper/core/browser";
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
