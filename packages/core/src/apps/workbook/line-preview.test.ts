import { expect, test } from "bun:test";
import type { Workbook } from "@dipper/contracts";
import { editWorkbook } from "../workbook.ts";
import { previewStructure } from "./line-preview.ts";
import type { LineOp } from "./lines.ts";

const original: Workbook = {
  revision: 4,
  version: 1,
  sheets: [
    {
      id: "forecast",
      name: "Forecast",
      kind: "sheet",
      cells: {
        A2: { text: "Sales" },
        B2: { value: 120 },
        C2: { formula: "=B2*3" },
      },
      sizes: { rows: { 2: 45 }, columns: { B: 87 } },
    },
    {
      id: "totals",
      name: "Totals",
      kind: "sheet",
      locked: true,
      cells: { A2: { formula: "=Forecast!B2+income" } },
    },
  ],
  ranges: [{ id: "top", name: "income", sheetId: "forecast", range: "B2", protected: true }],
};
const move: LineOp = {
  op: "moveLines",
  sheetId: "forecast",
  axis: "row",
  start: 2,
  count: 1,
  to: 8,
};

test("a local preview matches the server's cell, range, size and formula changes without advancing the revision", async () => {
  const before = structuredClone(original);
  const ops: LineOp[] = [
    move,
    { op: "insertLines", sheetId: "forecast", axis: "column", start: 1, count: 2 },
    { op: "deleteLines", sheetId: "forecast", axis: "row", start: 1, count: 1 },
  ];
  for (const op of ops) {
    const preview = await previewStructure(original, op);
    const { workbook } = await editWorkbook(original, original.revision, [op]);
    expect(preview).toEqual({ ...workbook, revision: original.revision });
    expect(original).toEqual(before);
  }
});

test("a preview refuses to lose a dependency or change a read-only tab", async () => {
  const remove: LineOp = {
    op: "deleteLines",
    sheetId: "forecast",
    axis: "row",
    start: 2,
    count: 1,
  };
  expect(await previewStructure(original, remove)).toContain("income");
  expect(await previewStructure(original, { ...move, sheetId: "totals" })).toContain("unlock");
  expect(await previewStructure(original, { ...move, sheetId: "gone" })).toContain("sheet");
});

test("live tab edits match saved order, lock, duplicate and cross-sheet references", async () => {
  const ops: Parameters<typeof previewStructure>[1][] = [
    { op: "moveSheet", sheetId: "forecast", position: 2 },
    { op: "lockSheet", sheetId: "forecast", locked: true },
    { op: "lockSheet", sheetId: "totals", locked: false },
    { op: "duplicateSheet", sheetId: "forecast", id: "copy", name: "Copy" },
    { op: "renameSheet", sheetId: "forecast", name: "Sam's plan" },
  ];
  for (const op of ops) {
    const preview = await previewStructure(original, op);
    const { workbook } = await editWorkbook(original, original.revision, [op]);
    expect(preview).toEqual({ ...workbook, revision: original.revision });
  }
});
