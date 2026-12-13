import { expect, test } from "bun:test";
import { formulaUpdates } from "./formula-updates.ts";

const source = { id: "source", kind: "sheet", name: "Jan sales" };
const plan = { id: "plan", kind: "sheet", name: "Plan" };
const insert = { op: "insertLines", sheetId: source.id, axis: "row", start: 3, count: 2 };
const rename = { op: "renameSheet", sheetId: source.id, name: "Sam's plan" };
function adjust(op: unknown, formula: string, local = false) {
  const book = {
    version: 1,
    revision: 1,
    sheets: [source, plan].map((sheet) => ({
      ...sheet,
      cells:
        sheet.id === (local ? source.id : plan.id)
          ? { A1: { text: "label" }, A2: { formula } }
          : {},
    })),
  };
  return formulaUpdates({ book, op }).map((cell) => cell.formula);
}

test("rewrite only references to this sheet, preserving text, named inputs, signs and absolute markers", () => {
  const formula = `=IF('Jan sales'!$A3>0,"B3",SUM($A$1:B3)+Plan!C4+monthly_fee)`;
  expect(adjust(insert, formula, true)).toEqual([
    `=IF('Jan sales'!$A5>0,"B3",SUM($A$1:B5)+Plan!C4+monthly_fee)`,
  ]);
  expect(adjust(insert, formula)).toEqual([
    `=IF('Jan sales'!$A5>0,"B3",SUM($A$1:B3)+Plan!C4+monthly_fee)`,
  ]);
  expect(adjust(rename, formula, true)).toEqual([
    `=IF('Sam''s plan'!$A3>0,"B3",SUM($A$1:B3)+Plan!C4+monthly_fee)`,
  ]);
  expect(adjust(insert, `=SUM('Jan sales'!B:B)+'Jan sales'!B2+Plan!B3`)).toEqual([]);
  expect(adjust({ ...insert, axis: "column" }, `=SUM('Jan sales'!D:D)+'Jan sales'!$D$10`)).toEqual([
    `=SUM('Jan sales'!F:F)+'Jan sales'!$F$10`,
  ]);
});

test("a broken or dynamic reference identifies the cell that must be fixed", () => {
  expect(() => adjust(insert, `=OFFSET('Jan sales'!C3,2,0)`)).toThrow(/Plan!A2/);
  expect(() => adjust({ ...insert, op: "deleteLines" }, `='Jan sales'!C3`)).toThrow(/Plan!A2/);
  expect(() => adjust({ ...rename, name: "Q1!Sales" }, `='Jan sales'!F2`)).toThrow(/name/);
  expect(() => adjust(insert, `='Jan sales'!G1000`)).toThrow(/past the edge/);
  expect(adjust(rename, '="INDIRECT(B1)"')).toEqual([]);
  expect(() => adjust({ ...insert, sheetId: "gone" }, "=C3")).toThrow(/sheet change/);
  expect(() => formulaUpdates({ book: {}, op: insert })).toThrow(/workbook change/);
});
