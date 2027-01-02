import { expect, it } from "bun:test";
import { highlightOf, type RuleAt } from "./highlight.ts";

type When = RuleAt<number>["when"];

const colored = (when: When, row: Readonly<Record<string, string | number | null>>): boolean =>
  highlightOf([{ when, color: "good" }], row).row === "good";

it("compares a day with the whole of it, whatever the time the cell holds", () => {
  const at = (op: When["op"], cell: string) =>
    colored({ field: "day", op, value: "2026-11-02" }, { day: cell });
  for (const cell of ["2026-11-02T00:00:00.000", "2026-11-02T13:30:00.000", "2026-11-02"]) {
    expect([at("equals", cell), at("gte", cell), at("lte", cell)]).toEqual([true, true, true]);
    expect([at("notEquals", cell), at("gt", cell), at("lt", cell)]).toEqual([false, false, false]);
  }
  expect(at("gt", "2026-11-03T00:00:00.000")).toBe(true);
  expect(at("lt", "2026-11-01T23:00:00.000")).toBe(true);
});

it("compares a time with the time", () => {
  const when: When = { field: "at", op: "gt", value: "2026-11-02T09:00:00.000" };
  expect(colored(when, { at: "2026-11-02T13:30:00.000" })).toBe(true);
  expect(colored(when, { at: "2026-11-02T08:00:00.000" })).toBe(false);
});

it("finds a date under the bucket its dataset returns it by", () => {
  const field = "orders.ordered_at";
  const when: When = { field, op: "equals", value: "2026-11-02" };
  const row = { "orders.ordered_at.week": "2026-11-02T00:00:00.000", "orders.count": 3 };
  expect(highlightOf([{ when, cell: field, color: "good" }], row)).toEqual({
    row: undefined,
    cells: { "orders.ordered_at.week": "good" },
  });
});
