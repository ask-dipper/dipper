import type { WorkbookSheet } from "@dipper/contracts";
import { expect, test } from "bun:test";
import { assess, referencesTo, type Evaluated } from "./dependencies.ts";

function rollingTotal(input: number): Evaluated {
  const sales: WorkbookSheet = {
    kind: "sheet",
    id: "sales",
    name: "Sales",
    cells: { B1: { value: input } },
  };
  const plan: WorkbookSheet = {
    kind: "sheet",
    id: "plan",
    name: "Plan",
    cells: {
      A1: { formula: "=ROUND(SUM(Sales!A1:B12),-2)" },
      C1: { formula: "=Sales!C1" },
    },
  };
  const dependencies = [
    {
      sheetId: "plan",
      address: "A1",
      sources: [{ sheetId: "sales", firstRow: 0, lastRow: 11, firstColumn: 0, lastColumn: 1 }],
    },
    {
      sheetId: "plan",
      address: "C1",
      sources: [{ sheetId: "sales", firstRow: 0, lastRow: 0, firstColumn: 2, lastColumn: 2 }],
    },
  ];
  for (let row = 2; row <= 600; row++) {
    const address = `A${String(row)}`;
    plan.cells[address] = { formula: `=SUM(A${String(row - 1)}:B${String(row - 1)})` };
    dependencies.push({
      sheetId: "plan",
      address,
      sources: [
        { sheetId: "plan", firstRow: row - 2, lastRow: row - 2, firstColumn: 0, lastColumn: 1 },
      ],
    });
  }
  return {
    book: {
      version: 1,
      revision: 1,
      sheets: [sales, plan],
      ranges: [
        { id: "sum", name: "plan_total", sheetId: "plan", range: "A600", protected: true },
        { id: "other", name: "other_total", sheetId: "plan", range: "C1", protected: true },
      ],
    },
    result: { values: {}, errors: [], dependencies },
  };
}

test("a rounded-away change still reaches a protected output through a long chain of ranges", () => {
  const before = rollingTotal(1);
  const checked = assess(before, rollingTotal(2));
  expect(checked.names).toEqual(["plan_total"]);
  const { review } = checked.details();
  expect(review.outputs.map((item) => item.name)).toEqual(["plan_total"]);
  const dependencies = referencesTo(before, "sales", ["B1", "D1"]);
  expect(dependencies.slice(0, 3)).toEqual(["Plan!A1", "Sales!B1", "Plan!A2"]);
  expect(dependencies.slice(-2)).toEqual(["Plan!A600", "plan_total"]);
  expect(dependencies).toHaveLength(602);
});

test("follows the edges of a rectangle and changes to the entire input sheet", () => {
  const before = rollingTotal(1);
  const after = rollingTotal(1);
  const source = after.book.sheets.find((sheet) => sheet.id === "sales");
  if (!source) {
    throw new Error("Missing Sales sheet");
  }
  const reported = (...cells: string[]) => referencesTo(before, "sales", cells);
  expect(reported("A13", "B13")).toEqual([]);
  expect(reported("A13", "B12")).toContain("plan_total");
  // Another change comes first. Even a reversed engine reference must still
  // be checked against the whole sheet when that sheet changes.
  const plan = after.book.sheets.find((sheet) => sheet.id === "plan");
  if (!plan) {
    throw new Error("Missing Plan sheet");
  }
  plan.cells["Z2"] = { value: 1 };
  for (const snapshot of [before, after]) {
    snapshot.book.sheets = snapshot.book.sheets.toReversed();
    const reference = snapshot.result.dependencies.find((item) => item.address === "C1");
    if (!reference) {
      throw new Error("Missing input for C1");
    }
    reference.sources = [
      { sheetId: "sales", firstRow: 2, lastRow: 0, firstColumn: 2, lastColumn: 2 },
    ];
  }
  source.name = "Actuals";
  expect(assess(before, after).names).toEqual(["plan_total", "other_total"]);
});

function named(formula: string): Evaluated {
  return {
    book: {
      version: 1,
      revision: 1,
      sheets: [
        { id: "plan", name: "Plan", kind: "sheet", cells: { A1: { value: 5 }, B1: { formula } } },
      ],
      ranges: [
        { id: "units", name: "Sold_units", range: "A1", sheetId: "plan", protected: true },
        { id: "plan", name: "Plan_total", range: "B1", sheetId: "plan", protected: true },
      ],
    },
    result: {
      dependencies: [{ sheetId: "plan", address: "B1", sources: [] }],
      values: {},
      errors: [],
    },
  };
}

test("keeps removed protected outputs in review, ignoring case, substrings and quoted data correctly", () => {
  const original = named("=SOLD_units+1");
  const removed = named("=sOld_Units+1");
  removed.book.ranges?.shift();
  expect(() => assess(original, removed)).toThrow("A formula still uses Sold_units");
  const quoted = named('=IF(1, "A ""Sold_units"" note", sold_units_other)');
  quoted.book.ranges?.shift();
  const change = assess(original, quoted);
  expect(change.names).toEqual(["Sold_units", "Plan_total"]);
  const { review, outputs } = change.details();
  expect(outputs.map((output) => output.name)).toEqual(["Plan_total"]);
  expect(review.outputs).toMatchObject([
    { name: "Sold_units", consumers: ["Plan!B1"] },
    { name: "Plan_total", consumers: [] },
  ]);
  expect(change.impact()).toEqual({ changes: review.changes, total: review.total });
  const tab = named(`='5" pipe'!A1+sold_units&"x"`);
  tab.book.ranges?.shift();
  expect(() => assess(original, tab)).toThrow("A formula still uses Sold_units");
});
