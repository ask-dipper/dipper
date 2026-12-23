import { describe, expect, it } from "bun:test";
import { fixedDateRangeProblems, isDateInputRef, parseFixedDateRange } from "./fixed.ts";

describe("fixed dataset date ranges", () => {
  it("recognizes input references vs fixed ranges", () => {
    expect(isDateInputRef("$dates")).toBe(true);
    expect(isDateInputRef("last 12 months")).toBe(false);
    expect(isDateInputRef(["2025-01-01", "2025-01-31"])).toBe(false);
    expect(isDateInputRef({ operator: "in_current", unit: "month" })).toBe(false);
  });

  it("parses supported relative phrases, tuples, and DateRangeValue objects", () => {
    expect(parseFixedDateRange("last 12 months")).toEqual({
      operator: "in_last",
      count: 12,
      unit: "month",
    });
    expect(parseFixedDateRange("Last 4 Completed Weeks")).toEqual({
      operator: "in_last",
      count: 4,
      unit: "week",
      completed: true,
    });
    expect(parseFixedDateRange("this month")).toEqual({ operator: "in_current", unit: "month" });
    expect(parseFixedDateRange("last month")).toEqual({
      operator: "in_last",
      count: 1,
      unit: "month",
      completed: true,
    });
    expect(parseFixedDateRange("next week")).toEqual({
      operator: "in_next",
      count: 1,
      unit: "week",
      completed: true,
    });
    expect(parseFixedDateRange("today")).toEqual({ operator: "in_current", unit: "day" });
    expect(parseFixedDateRange("yesterday")).toEqual({
      operator: "in_last",
      count: 1,
      unit: "day",
      completed: true,
    });
    expect(parseFixedDateRange(["2025-01-01", "2025-03-31"])).toEqual({
      operator: "between",
      start: "2025-01-01",
      end: "2025-03-31",
    });
    const obj = { operator: "in_last" as const, count: 6, unit: "month" as const };
    expect(parseFixedDateRange(obj)).toEqual(obj);
  });

  it("rejects invalid phrases and reversed date tuples", () => {
    for (const phrase of [
      "sometime soon",
      "$dates",
      "last weeks",
      "this weeks",
      "this 3 days",
      "last 0 days",
      "last 1001 days",
    ]) {
      expect(parseFixedDateRange(phrase)).toBeUndefined();
    }
    expect(fixedDateRangeProblems("sometime soon", "monday")[0]).toContain(
      "not a valid fixed date range",
    );
    expect(fixedDateRangeProblems(["2025-05-01", "2025-04-01"], "monday")[0]).toContain("after");
  });
});
