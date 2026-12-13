import { BooleanNumber } from "@univerjs/presets";
import { expect, test } from "bun:test";
import type { WorkbookSheet } from "@dipper/core/browser";
import { sheetData, readSheet, autoRows } from "./cells.ts";

test("the grid preserves values, literal text, cross-sheet formulas and formatting without storing cached results", () => {
  const input: WorkbookSheet = {
    id: "totals",
    name: "Totals",
    kind: "sheet",
    cells: {
      A1: { text: "=1+1" },
      A2: { value: false },
      B2: { value: 0 },
      C3: {
        formula: "=Sheet1!A1*2",
        size: 14,
        format: "$#,##0.00",
        bold: true,
        italic: true,
        align: "right",
        fill: "#00ff11",
      },
      A3: { text: "Should clip the long text", wrap: "clip" },
      A4: { text: "Use the next empty cell", wrap: "overflow" },
      AZ1000: { text: "Plan", wrap: "wrap", underline: true, color: "#123456", vertical: "middle" },
      D4: { bold: true },
    },
  };
  const sheet = sheetData(input, "Plus Jakarta Sans Variable");
  const formula = sheet.cellData[2]?.[2];
  expect(formula).toMatchObject({ f: "=Sheet1!A1*2" });
  if (!formula) {
    throw new Error("Missing formula");
  }
  formula.v = 100;
  expect(readSheet(sheet, {}, () => "")).toEqual(input);
});

test("resolves shared formulas, rich text and style IDs without carrying engine or permission data", () => {
  const sheet = sheetData({ id: "plan", name: "Plan", kind: "sheet", cells: {} }, "Dipper");
  sheet.cellData = {
    0: {
      0: { v: 2, si: "copied", s: "bold" },
      1: { p: { id: "text", documentStyle: {}, body: { dataStream: "Text\r\n" } } },
    },
  };
  expect(
    readSheet(sheet, { bold: { bl: BooleanNumber.TRUE, ff: "Arial" } }, () => "=C1*2").cells,
  ).toEqual({
    A1: { formula: "=C1*2", bold: true },
    B1: { text: "Text" },
  });
});

test("manual sizes round trip while auto heights stay local to the grid", () => {
  const input: WorkbookSheet = {
    id: "sales",
    name: "Sales",
    kind: "sheet",
    cells: {},
    sizes: { columns: { A: 185, AZ: 140 }, rows: { 1: 36, 1000: 40 } },
  };
  const sheet = sheetData(input, "Dipper");
  expect(sheet.columnData[0]).toEqual({ w: 185 });
  expect(sheet.rowData[999]).toMatchObject({ h: 40, ia: BooleanNumber.FALSE });
  sheet.rowData[7] = { ia: BooleanNumber.TRUE, ah: 63 };
  expect(readSheet(sheet, {}, () => "")).toEqual(input);
});

test("reopening measures each wrapped, multiline or enlarged row once and respects manual heights", () => {
  const rows = autoRows({
    id: "plan",
    name: "Plan",
    kind: "sheet",
    sizes: { rows: { 2: 42 }, columns: {} },
    cells: {
      A1: { text: "One long line", wrap: "wrap" },
      B1: { text: "Two", wrap: "wrap" },
      A2: { text: "Manual", wrap: "wrap" },
      A3: { text: "Three\nlines" },
      A4: { value: 5, size: 20 },
      A5: { text: "Normal" },
      B5: { text: "Cut off", wrap: "clip" },
    },
  });
  expect(rows.map(({ startRow }) => startRow)).toEqual([0, 2, 3]);
});
