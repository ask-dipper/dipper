import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import type { Weekday } from "./calendar.ts";
import { dateRangeProblems, DateRangeValue } from "./expression.ts";
import { periodOf, resolveDates } from "./resolve.ts";

// November 18, 2026 is a Wednesday.
const TODAY = "2026-11-18";

function resolve(value: DateRangeValue, today = TODAY, weekStart: Weekday = "monday") {
  const resolved = resolveDates(value, today, weekStart);
  return "spans" in resolved
    ? { match: resolved.match, periods: resolved.spans.map(periodOf) }
    : resolved;
}

const within = (first: string | null, last: string | null) => ({
  match: "in" as const,
  periods: [{ first, last }],
});

describe("resolveDates", () => {
  it.each<[string, DateRangeValue, ReturnType<typeof within>]>([
    [
      "the last 7 days, ending today",
      { operator: "in_last", count: 7, unit: "day" },
      within("2026-11-12", "2026-11-18"),
    ],
    [
      "the last 8 completed weeks, ending last week",
      { operator: "in_last", count: 8, unit: "week", completed: true },
      within("2026-09-21", "2026-11-15"),
    ],
    [
      "the next 7 days, from tomorrow",
      { operator: "in_next", count: 7, unit: "day" },
      within("2026-11-19", "2026-11-25"),
    ],
    [
      "the next completed week",
      { operator: "in_next", count: 1, unit: "week", completed: true },
      within("2026-11-23", "2026-11-29"),
    ],
    [
      "month to date, through today",
      { operator: "in_current", unit: "month" },
      within("2026-11-01", "2026-11-18"),
    ],
    [
      "on a date, that one day",
      { operator: "on", date: "2026-11-01" },
      within("2026-11-01", "2026-11-01"),
    ],
    ["before a date", { operator: "before", date: "2026-11-01" }, within(null, "2026-10-31")],
    [
      "on or before a date",
      { operator: "on_or_before", date: "2026-11-01" },
      within(null, "2026-11-01"),
    ],
    ["after a date", { operator: "after", date: "2026-11-01" }, within("2026-11-02", null)],
    [
      "on or after a date",
      { operator: "on_or_after", date: "2026-11-01" },
      within("2026-11-01", null),
    ],
    [
      "between two dates, both included",
      { operator: "between", start: "2024-02-01", end: "2024-02-29" },
      within("2024-02-01", "2024-02-29"),
    ],
    [
      "consecutive periods as one",
      { operator: "is", unit: "month", values: ["2026-10-01", "2026-09-01"] },
      within("2026-09-01", "2026-10-31"),
    ],
  ])("resolves %s", (_name, value, expected) => {
    expect(resolve(value)).toEqual(expected);
  });

  it("keeps periods with gaps apart", () => {
    const value: DateRangeValue = {
      operator: "is",
      unit: "month",
      values: ["2026-12-01", "2026-09-01", "2026-10-01"],
    };
    expect(resolve(value)).toEqual({
      match: "in",
      periods: [
        { first: "2026-09-01", last: "2026-10-31" },
        { first: "2026-12-01", last: "2026-12-31" },
      ],
    });
  });

  it.each<[string, DateRangeValue, { first: string; last: string }]>([
    [
      "not in the last",
      { operator: "not_in_last", count: 7, unit: "day" },
      { first: "2026-11-12", last: "2026-11-18" },
    ],
    [
      "is not",
      { operator: "is_not", unit: "week", values: ["2026-11-09"] },
      { first: "2026-11-09", last: "2026-11-15" },
    ],
  ])("leaves out the dates in %s", (_name, value, period) => {
    expect(resolve(value)).toEqual({ match: "not_in", periods: [period] });
  });

  it("checks for empty dates", () => {
    expect(resolve({ operator: "is_null" })).toEqual({ match: "null" });
    expect(resolve({ operator: "is_not_null" })).toEqual({ match: "not_null" });
  });

  it("starts weeks on the client's week start", () => {
    const completed: DateRangeValue = {
      operator: "in_last",
      count: 8,
      unit: "week",
      completed: true,
    };
    expect(resolve(completed, TODAY, "sunday")).toEqual(within("2026-09-20", "2026-11-14"));
    expect(resolve({ operator: "in_current", unit: "week" }, TODAY, "sunday")).toEqual(
      within("2026-11-15", "2026-11-18"),
    );
  });

  it("handles month ends, leap days, and year ends", () => {
    // A month ago from March 30 is February 28, since February has no 30th.
    expect(resolve({ operator: "in_last", count: 1, unit: "month" }, "2026-03-30")).toEqual(
      within("2026-02-28", "2026-03-30"),
    );
    expect(resolve({ operator: "in_current", unit: "month" }, "2024-02-29")).toEqual(
      within("2024-02-01", "2024-02-29"),
    );
    expect(
      resolve({ operator: "in_last", count: 1, unit: "day", completed: true }, "2027-01-01"),
    ).toEqual(within("2026-12-31", "2026-12-31"));
    expect(
      resolve({ operator: "in_last", count: 1, unit: "year", completed: true }, "2025-03-01"),
    ).toEqual(within("2024-01-01", "2024-12-31"));
  });
});

describe("DateRangeValue", () => {
  it("accepts every operator's shape and refuses mixed ones", () => {
    expect(
      Value.Check(DateRangeValue, {
        operator: "in_last",
        count: 8,
        unit: "week",
        completed: true,
        compare: "previous_period",
      }),
    ).toBe(true);
    expect(Value.Check(DateRangeValue, { operator: "on", date: "2026-11-01" })).toBe(true);
    expect(Value.Check(DateRangeValue, { operator: "on" })).toBe(false);
    expect(Value.Check(DateRangeValue, { operator: "in_last", unit: "week" })).toBe(false);
    expect(Value.Check(DateRangeValue, { operator: "before", date: "2026-02-30" })).toBe(false);
    expect(
      Value.Check(DateRangeValue, {
        operator: "between",
        start: "2026-01-01",
        end: "2026-01-31",
        compare: "next_year",
      }),
    ).toBe(false);
    expect(Value.Check(DateRangeValue, { operator: "in_last", count: 1, unit: "hour" })).toBe(
      false,
    );
  });
});

describe("dateRangeProblems", () => {
  it("needs each period to start on the unit's first day, with the client's week start", () => {
    const value: DateRangeValue = { operator: "is", unit: "week", values: ["2026-11-15"] };
    expect(dateRangeProblems(value, "monday")).toEqual([
      "2026-11-15 isn't the first day of a week.",
    ]);
    expect(dateRangeProblems(value, "sunday")).toEqual([]);
    expect(
      dateRangeProblems({ operator: "is_not", unit: "month", values: ["2026-11-02"] }, "monday"),
    ).toEqual(["2026-11-02 isn't the first day of a month."]);
  });

  it("refuses a period listed twice and a range that ends before it starts", () => {
    expect(
      dateRangeProblems(
        { operator: "is", unit: "day", values: ["2026-11-02", "2026-11-02"] },
        "monday",
      ),
    ).toEqual(["is lists a period more than once."]);
    expect(
      dateRangeProblems({ operator: "between", start: "2026-11-02", end: "2026-11-01" }, "monday"),
    ).toEqual(["between starts on 2026-11-02, after its end on 2026-11-01."]);
  });
});
