import { describe, expect, it } from "bun:test";
import type { WarehouseSource } from "@dipper/core/browser";
import {
  editWorkbookWording,
  refreshWorkbookWording,
  warehouseRequests,
} from "./workbook-wording.ts";

const preview = "a".repeat(64);
const source: WarehouseSource = { layout: "flat", dataset: { measures: ["sales.net_revenue"] } };
const addWarehouse = { op: "addWarehouse", sheetId: "actuals", name: "Actuals", source, preview };
const shown = { title: "Plan", sheets: new Map([["plan", "Plan 2027"]]) };

const allowing = (ops: unknown[], purpose?: string) =>
  editWorkbookWording({ app: "plan", revision: 3, ops, purpose }, shown)?.allowing ?? "";

describe("editWorkbookWording", () => {
  it("refuses ops that aren't a workbook edit", () => {
    expect(editWorkbookWording({ app: "plan", ops: [{ op: "explode" }] })).toBeUndefined();
  });

  it("asks to add a lone warehouse tab, falling back to the app ID for a title", () => {
    expect(editWorkbookWording({ app: "plan", revision: 3, ops: [addWarehouse] })).toEqual({
      question: "Add Actuals to plan?",
      allowing: "Add a read-only warehouse tab. Each person needs access to its data.",
    });
  });

  it("names new tabs, copies and linked outputs, and the sheets they create", () => {
    const text = allowing([
      addWarehouse,
      { op: "snapshot", sheetId: "actuals", id: "copy", name: "Copy" },
      {
        op: "addOutput",
        sheetId: "linked",
        name: "Linked",
        source: { app: "budget", id: "total" },
      },
      { op: "lockSheet", sheetId: "copy", locked: false },
    ]);
    expect(text).toContain("Add Actuals as a read-only warehouse tab with sales.net_revenue.");
    expect(text).toContain("Copy Actuals into Copy as ordinary editable cells.");
    expect(text).toContain("Add Linked linked to budget / total.");
    expect(text).toContain("Unlock Copy.");
  });

  it("names every tab change with the sheet's current name", () => {
    const text = allowing([
      { op: "renameSheet", sheetId: "plan", name: "Plan 2028" },
      { op: "moveSheet", sheetId: "plan", position: 2 },
      { op: "duplicateSheet", sheetId: "plan", id: "twin", name: "Twin" },
      { op: "lockSheet", sheetId: "twin", locked: true },
      { op: "deleteSheet", sheetId: "twin", name: "Twin" },
    ]);
    expect(text).toContain("Rename Plan 2027 to Plan 2028");
    expect(text).toContain("Move Plan 2028 to position 2.");
    expect(text).toContain("Duplicate Plan 2028 as Twin.");
    expect(text).toContain("Lock Twin.");
    expect(text).toContain("Delete the sheet Twin and all its cells");
  });

  it("names rows and columns by their labels", () => {
    const lines = { sheetId: "plan", axis: "column", start: 2, count: 2 };
    expect(allowing([{ op: "insertLines", ...lines }])).toContain(
      "Insert blank columns B–C on Plan 2027.",
    );
    expect(allowing([{ op: "deleteLines", ...lines, axis: "row", count: 1 }])).toContain(
      "Delete row 2 on Plan 2027",
    );
    expect(allowing([{ op: "moveLines", ...lines, count: 1, to: 5 }])).toContain(
      "Move column B to column E on Plan 2027.",
    );
  });

  it("states ranges, sizes and removals one by one in a short edit", () => {
    const text = allowing([
      { op: "removeRange", sheetId: "plan", id: "total" },
      { op: "setSizes", sheetId: "plan", sizes: null },
      { op: "removeSheet", sheetId: "plan" },
    ]);
    expect(text).toContain("Remove the name total on Plan 2027.");
    expect(text).toContain("Reset row heights and column widths on Plan 2027.");
    expect(text).toContain("Remove the empty sheet Plan 2027.");
  });

  it("counts ranges and resized sheets in a long edit, and asks with its purpose", () => {
    const range = { op: "defineRange", sheetId: "plan", range: "A1:B2" };
    const ops = [
      { ...range, id: "one", name: "one", protected: true },
      { ...range, id: "two", name: "two", protected: false },
      { ...range, id: "three", name: "three", protected: false },
      { op: "setSizes", sheetId: "plan", sizes: { rows: {}, columns: {} } },
    ];
    const wording = editWorkbookWording(
      { app: "plan", revision: 3, ops, purpose: "Tidy up." },
      shown,
    );
    expect(wording?.question).toBe("Tidy up in Plan?");
    expect(wording?.allowing).toContain("Resize rows or columns on Plan 2027.");
    expect(wording?.allowing).toContain("Define 1 protected range.");
    expect(wording?.allowing).toContain("Define 2 named ranges.");
  });

  it("names a protected range in a short edit", () => {
    const op = { op: "defineRange", sheetId: "plan", id: "one", name: "one", range: "A1:B2" };
    expect(allowing([{ ...op, protected: true }])).toContain(
      "Name Plan 2027!A1:B2 one and protect it.",
    );
    expect(allowing([{ ...op, protected: false }])).toContain("one without protection.");
  });
});

describe("warehouseRequests", () => {
  it("lists the warehouse tabs an edit adds, or none", () => {
    expect(warehouseRequests({ app: "plan", revision: 3, ops: [addWarehouse] })).toEqual([
      { app: "plan", revision: 3, source, preview },
    ]);
    const lock = { op: "lockSheet", sheetId: "plan", locked: true };
    expect(warehouseRequests({ app: "plan", revision: 3, ops: [lock] })).toBeUndefined();
    expect(warehouseRequests({ app: "plan", ops: [addWarehouse] })).toBeUndefined();
  });
});

describe("refreshWorkbookWording", () => {
  it("asks to refresh a tab by its name, or to apply a reviewed refresh", () => {
    expect(refreshWorkbookWording({ app: "plan", sheetId: "plan" }, shown).question).toBe(
      "Refresh Plan 2027 in Plan?",
    );
    expect(refreshWorkbookWording({ app: "plan", sheetId: "other", confirm: "x" }).question).toBe(
      "Apply the reviewed refresh to other in plan?",
    );
  });
});
