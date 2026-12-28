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

test("tracks a whole column through a cycle, but not another sheet or an adjacent column", () => {
  const snapshot = rollingTotal(1);
  const plan = snapshot.book.sheets.find((s) => s.id === "plan");
  if (!plan) {
    throw new Error("Missing Plan sheet");
  }
  const column = {
    sheetId: "sales",
    firstRow: 0,
    lastRow: 4_294_967_295,
    firstColumn: 4,
    lastColumn: 4,
  };
  const cell = { sheetId: "plan", firstRow: 0, lastRow: 0, firstColumn: 3, lastColumn: 3 };
  plan.cells["D1"] = { formula: "=SUM(Sales!E:E)+E1" };
  plan.cells["E1"] = { formula: "=D1+D1" };
  snapshot.result.dependencies.push(
    { sheetId: "plan", address: "E1", sources: [cell, cell] },
    {
      sheetId: "plan",
      address: "D1",
      sources: [column, { ...cell, firstColumn: 4, lastColumn: 4 }],
    },
  );

  const from = (...addresses: string[]) => referencesTo(snapshot, "sales", addresses, new Map());
  expect(from("D1", "F1000")).toEqual([]);
  expect(from("D1", "E1000")).toEqual(["Plan!D1", "Sales!E1000", "Plan!E1"]);
});

test("follows the edges of a rectangle and changes to the entire input sheet", () => {
  const before = rollingTotal(1);
  const after = rollingTotal(1);
  const source = after.book.sheets.find((sheet) => sheet.id === "sales");
  if (!source) {
    throw new Error("Missing Sales sheet");
  }
  const links = new Map([["sum", ["Budget"]]]);
  const reported = (...cells: string[]) => referencesTo(before, "sales", cells, links);
  expect(reported("A13", "B13")).toEqual([]);
  expect(reported("A13", "B12")).toContain("Budget");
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
  expect(assess(before, after, links).names).toEqual(["plan_total", "other_total"]);
});

test("a long chain doesn't rescan every unrelated input at every step", () => {
  const snapshot = rollingTotal(1);
  let reads = 0;
  function watch(address: string, first: number, last: number, column: number) {
    const cell = snapshot.result.dependencies.find((item) => item.address === address);
    if (!cell) {
      throw new Error(`Missing formula at ${address}`);
    }
    cell.sources.push({
      sheetId: "plan",
      get firstRow() {
        reads++;
        return first;
      },
      lastRow: last,
      firstColumn: column,
      lastColumn: column,
    });
  }
  watch("C1", 0, 999, 30); // Another column.
  watch("C1", 900, 901, 0); // A short range below the chain.
  watch("A2", 900, 999, 0); // A second input of a formula reached near the start.
  expect(referencesTo(snapshot, "sales", ["B1"], new Map())).toContain("Plan!A600");
  expect(reads).toBeLessThan(20);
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
