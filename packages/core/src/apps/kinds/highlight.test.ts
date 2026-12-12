import { describe, expect, it } from "bun:test";
import { highlightCells, highlightFields, highlightOf, type Highlight } from "@dipper/contracts";

const row = { product: "Quilt", days_left: 9, is_new: true, restock_on: "2026-11-20T00:00:00.000" };

const low: Highlight[number] = {
  when: { field: "days_left", op: "lt", value: 14 },
  color: "bad",
};

describe("which rows and cells a table highlights", () => {
  it("colors the row for a rule without a cell, and the cell for one with", () => {
    const fresh: Highlight[number] = {
      when: { field: "is_new", op: "equals", value: true },
      cell: "product",
      color: "accent",
    };
    expect(highlightOf([low, fresh], row)).toEqual({ row: "bad", cells: { product: "accent" } });
    expect(highlightOf([low, fresh], { ...row, days_left: 30, is_new: false })).toEqual({
      cells: {},
    });
  });

  it("lets the last matching rule win", () => {
    const warn: Highlight[number] = {
      when: { field: "days_left", op: "lte", value: 9 },
      color: "warning",
    };
    expect(highlightOf([low, warn], row).row).toBe("warning");
    expect(highlightOf([warn, low], row).row).toBe("bad");
  });

  it("compares numbers as numbers, and text and dates in order", () => {
    const when = (op: Highlight[number]["when"]["op"], field: string, value: string | number) =>
      highlightOf([{ when: { field, op, value }, color: "good" }], row).row;
    expect(when("gte", "days_left", 9)).toBe("good");
    expect(when("gt", "days_left", 9)).toBeUndefined();
    expect(when("notEquals", "days_left", 10)).toBe("good");
    expect(when("gte", "restock_on", "2026-11-01")).toBe("good");
    expect(when("lt", "restock_on", "2026-11-01")).toBeUndefined();
    expect(when("equals", "product", "Quilt")).toBe("good");
  });

  it("meets no condition with an empty cell, a missing column, or a value of another type", () => {
    const rule = (field: string, value: string | number): Highlight => [
      { when: { field, op: "notEquals", value }, color: "good" },
    ];
    expect(highlightOf(rule("days_left", 1), { days_left: null }).row).toBeUndefined();
    expect(highlightOf(rule("nowhere", 1), row).row).toBeUndefined();
    expect(highlightOf(rule("days_left", "9"), row).row).toBeUndefined();
  });
});

describe("what is wrong with a table's highlight", () => {
  it("lists the cells its rules color and the fields they test", () => {
    const highlight: Highlight = [low, { ...low, cell: "days_left" }];
    expect(highlightCells(highlight)).toEqual(["days_left"]);
    expect(highlightFields(highlight)).toEqual(["days_left", "days_left"]);
  });
});
