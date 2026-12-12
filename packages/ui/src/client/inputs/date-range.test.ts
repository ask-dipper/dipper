import type { DateRangeValue } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { localDateOf, dayOf, formOf, gridCells, ruleOf, toggled, withUnit } from "./date-range.ts";

const last8: DateRangeValue = {
  operator: "in_last",
  count: 8,
  unit: "week",
  completed: true,
  compare: "previous_period",
};

describe("ruleOf", () => {
  it.each<DateRangeValue>([
    last8,
    { operator: "not_in_last", count: 7, unit: "day" },
    { operator: "in_current", unit: "quarter" },
    { operator: "is", unit: "month", values: ["2026-09-01", "2026-10-01"] },
    { operator: "on", date: "2026-11-03", compare: "same_weekdays_last_year" },
    { operator: "between", start: "2026-09-14", end: "2026-10-09" },
    { operator: "is_null" },
  ])("gives back the complete rule %j", (value) => {
    expect(ruleOf(formOf(value))).toEqual({ ok: true, value });
  });

  it("is all dates when no rule is chosen", () => {
    expect(ruleOf(formOf(null))).toEqual({ ok: true, value: null });
  });

  it("keeps the count, unit, completed, and comparison when the rule changes", () => {
    expect(ruleOf({ ...formOf(last8), operator: "in_next" })).toEqual({
      ok: true,
      value: { ...last8, operator: "in_next" },
    });
    expect(ruleOf({ ...formOf(last8), operator: "in_current" })).toEqual({
      ok: true,
      value: { operator: "in_current", unit: "week", compare: "previous_period" },
    });
  });

  it.each(["", "1.5", "1001"])("needs a whole count from 1 to 1,000, not %j", (count) => {
    expect(ruleOf({ ...formOf(last8), count })).toEqual({
      ok: false,
      missing: "Enter a whole number from 1 to 1,000.",
    });
  });

  it("says what else is missing", () => {
    const blank = formOf(null);
    expect(ruleOf({ ...blank, operator: "is", unit: "quarter" })).toEqual({
      ok: false,
      missing: "Choose at least one quarter.",
    });
    expect(ruleOf({ ...blank, operator: "on" })).toEqual({ ok: false, missing: "Choose a date." });
    expect(ruleOf({ ...blank, operator: "between" })).toEqual({
      ok: false,
      missing: "Choose a start date.",
    });
    expect(ruleOf({ ...blank, operator: "between", start: "2026-11-02" })).toEqual({
      ok: false,
      missing: "Choose an end date.",
    });
  });
});

describe("withUnit", () => {
  const days = { ...formOf(null), operator: "is" as const, unit: "day" as const };

  it("moves each period to the first day of the new unit, once each", () => {
    const form = { ...days, values: ["2026-03-04", "2026-03-05"] };
    expect(withUnit(form, "week", "sunday")).toMatchObject({
      unit: "week",
      values: ["2026-03-01"],
    });
    expect(withUnit(form, "month", "monday")).toMatchObject({
      unit: "month",
      values: ["2026-03-01"],
    });
  });
});

describe("toggled", () => {
  it("adds a period in order, or removes it", () => {
    expect(toggled(["2026-03-01", "2026-05-01"], "2026-04-01")).toEqual([
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
    ]);
    expect(toggled(["2026-03-01", "2026-04-01"], "2026-03-01")).toEqual(["2026-04-01"]);
  });
});

describe("gridCells", () => {
  it("lists a year's months or quarters, or a decade's years", () => {
    expect(gridCells(2026, "month")).toHaveLength(12);
    expect(gridCells(2026, "month").at(-1)).toBe("2026-12-01");
    expect(gridCells(2026, "quarter")).toEqual([
      "2026-01-01",
      "2026-04-01",
      "2026-07-01",
      "2026-10-01",
    ]);
    expect(gridCells(2026, "year")).toEqual(
      Array.from({ length: 10 }, (_, i) => `${String(2020 + i)}-01-01`),
    );
  });
});

describe("dayOf and localDateOf", () => {
  it("convert between days and the calendar's local dates", () => {
    expect(dayOf(new Date(2026, 2, 8))).toBe("2026-03-08");
    expect(localDateOf("2026-03-08")).toEqual(new Date(2026, 2, 8));
  });
});
