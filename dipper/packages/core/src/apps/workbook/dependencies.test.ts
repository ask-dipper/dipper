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
        { id: "sum", name: "plan_total", sheetId: "plan", range: "A600", protected: false },
        { id: "other", name: "other_total", sheetId: "plan", range: "C1", protected: true },
      ],
    },
    result: { values: {}, errors: [], dependencies },
  };
}

test("a rounded-away change still reaches a linked output through a long chain of ranges", () => {
  const before = rollingTotal(1);
  const links = new Map([["sum", ["Budget"]]]);
  const review = assess(before, rollingTotal(2), links);
  expect(review.outputs.map((item) => item.name)).toEqual(["plan_total"]);
  const dependencies = referencesTo(before, "sales", ["B1", "D1"], links);
  expect(dependencies.slice(0, 3)).toEqual(["Plan!A1", "Sales!B1", "Plan!A2"]);
  expect(dependencies.slice(-3)).toEqual(["Plan!A600", "plan_total", "Budget"]);
  expect(dependencies).toHaveLength(603);
});

test("reports overlapping changed inputs once in first-use order without skipping other consumers", () => {
  const snapshot = rollingTotal(1);
  const plan = snapshot.book.sheets.find((tab) => tab.id === "plan");
  if (!plan) {
    throw new Error("Missing Plan sheet");
  }
  plan.cells["D1"] = { formula: "=SUM(Sales!B1:D12)" };
  snapshot.result.dependencies.push({
    sheetId: "plan",
    address: "D1",
    sources: [{ sheetId: "sales", firstRow: 0, lastRow: 11, firstColumn: 1, lastColumn: 3 }],
  });
  snapshot.book.ranges?.push({
    id: "inputs",
    name: "sales_inputs",
    sheetId: "sales",
    range: "B1:E12",
    protected: true,
  });
  const changed = ["D1", "B2", "B1", "E1", "F1"];
  const links = new Map([["inputs", ["Planning"]]]);
  const found = referencesTo(snapshot, "sales", changed, links);
  expect(found.slice(0, 3)).toEqual(["Plan!A1", "Sales!B2", "Sales!B1"]);
  expect(found.slice(-6)).toEqual([
    "Plan!D1",
    "Sales!D1",
    "plan_total",
    "sales_inputs",
    "Sales!E1",
    "Planning",
  ]);
  expect(found.filter((label) => label.startsWith("Sales!"))).toEqual([
    "Sales!B2",
    "Sales!B1",
    "Sales!D1",
    "Sales!E1",
  ]);
});
