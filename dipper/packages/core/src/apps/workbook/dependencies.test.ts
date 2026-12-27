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
  const checked = assess(before, rollingTotal(2), links);
  expect(checked.names).toEqual(["plan_total"]);
  const { review } = checked.details();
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
  expect(() => assess(original, removed, new Map())).toThrow("A formula still uses Sold_units");
  const quoted = named('=IF(1, "A ""Sold_units"" note", sold_units_other)');
  quoted.book.ranges?.shift();
  const change = assess(original, quoted, new Map());
  expect(change.names).toEqual(["Sold_units", "Plan_total"]);
  const { review, outputs } = change.details();
  expect(outputs.map((output) => output.name)).toEqual(["Plan_total"]);
  expect(review.outputs).toMatchObject([
    { name: "Sold_units", consumers: ["Plan!B1"] },
    { name: "Plan_total", consumers: [] },
  ]);
  expect(change.impact()).toEqual({ changes: review.changes, total: review.total });
});

test("checking an edit protects dependent ranges and consumer links without requesting a report", () => {
  const before = named("=SOLD_units+1");
  const after = named("=SOLD_units+1");
  const units = after.book.ranges?.[0];
  if (!units) {
    throw new Error("Missing units range");
  }
  units.range = "A2";
  const links = new Map([["units", ["Restricted app"]]]);
  const change = assess(before, after, links);
  expect(change.names).toEqual(["Sold_units", "Plan_total"]);
  expect(change.details().outputs[0]?.consumers).toEqual(["Plan!B1", "Restricted app"]);
  units.range = "A1:A2";
  expect(() => assess(before, after, links)).toThrow("Another app uses Sold_units");
});
