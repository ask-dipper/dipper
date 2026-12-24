import { describe, expect, it } from "bun:test";
import type { Weekday } from "./calendar.ts";
import { inputDates, resolveComparison } from "./compare.ts";
import type { Compare, DateRangeValue } from "./expression.ts";
import { periodOf } from "@dipper/contracts";

// November 18, 2026 is a Wednesday.
const TODAY = "2026-11-18";

function compare(
  value: DateRangeValue,
  kind: Compare,
  today = TODAY,
  weekStart: Weekday = "monday",
) {
  const result = resolveComparison(value, kind, today, weekStart);
  if (!result.ok) {
    return result;
  }
  const label = (span: { start: string; end: string }) => {
    const { first, last } = periodOf(span);
    return `${first}..${last}`;
  };
  return { current: label(result.current), comparison: label(result.comparison) };
}

const month: DateRangeValue = { operator: "in_current", unit: "month" };

describe("resolveComparison", () => {
  it("compares month to date with the same days of last month, both ending yesterday", () => {
    expect(compare(month, "previous_period")).toEqual({
      current: "2026-11-01..2026-11-17",
      comparison: "2026-10-01..2026-10-17",
    });
  });

  it("compares with the same dates last year, or the same weekdays 364 days back", () => {
    expect(compare(month, "same_period_last_year")).toEqual({
      current: "2026-11-01..2026-11-17",
      comparison: "2025-11-01..2025-11-17",
    });
    expect(compare(month, "same_weekdays_last_year")).toEqual({
      current: "2026-11-01..2026-11-17",
      comparison: "2025-11-02..2025-11-18",
    });
  });

  it.each<[string, DateRangeValue, string, string]>([
    [
      "8 completed weeks with the 8 before them",
      { operator: "in_last", count: 8, unit: "week", completed: true },
      "2026-09-21..2026-11-15",
      "2026-07-27..2026-09-20",
    ],
    [
      "consecutive months with the months before them",
      { operator: "is", unit: "month", values: ["2026-09-01", "2026-10-01"] },
      "2026-09-01..2026-10-31",
      "2026-07-01..2026-08-31",
    ],
    [
      "the current week, cut at yesterday, with the same days of last week",
      { operator: "is", unit: "week", values: ["2026-11-16"] },
      "2026-11-16..2026-11-17",
      "2026-11-09..2026-11-10",
    ],
    [
      "the last 7 days, cut at yesterday, with the 6 days before",
      { operator: "in_last", count: 7, unit: "day" },
      "2026-11-12..2026-11-17",
      "2026-11-06..2026-11-11",
    ],
    [
      "the last 7 days, including today, with the 7 days before",
      { operator: "in_last", count: 7, unit: "day", includeToday: true },
      "2026-11-12..2026-11-18",
      "2026-11-05..2026-11-11",
    ],
    [
      "month to date, including today, with the same days of last month",
      { operator: "in_current", unit: "month", includeToday: true },
      "2026-11-01..2026-11-18",
      "2026-10-01..2026-10-18",
    ],
    [
      "8 completed weeks, which never reach today, as without it",
      { operator: "in_last", count: 8, unit: "week", completed: true, includeToday: true },
      "2026-09-21..2026-11-15",
      "2026-07-27..2026-09-20",
    ],
    [
      "dates between with the same number of days before",
      { operator: "between", start: "2026-11-01", end: "2026-11-10" },
      "2026-11-01..2026-11-10",
      "2026-10-22..2026-10-31",
    ],
  ])("previous_period compares %s", (_name, value, current, comparison) => {
    expect(compare(value, "previous_period")).toEqual({ current, comparison });
  });

  it("compares a period so far with the same point in the period before", () => {
    const quarter: DateRangeValue = { operator: "in_current", unit: "quarter" };
    expect(compare(quarter, "previous_period", "2026-05-18")).toEqual({
      current: "2026-04-01..2026-05-17",
      comparison: "2026-01-01..2026-02-17",
    });
    // March 30 less a month is February's last day.
    expect(compare(month, "previous_period", "2026-03-31")).toEqual({
      current: "2026-03-01..2026-03-30",
      comparison: "2026-02-01..2026-02-28",
    });
    const year: DateRangeValue = { operator: "in_current", unit: "year" };
    expect(compare(year, "previous_period", "2024-03-01")).toEqual({
      current: "2024-01-01..2024-02-29",
      comparison: "2023-01-01..2023-02-28",
    });
    expect(compare(year, "previous_period", "2025-03-01")).toEqual({
      current: "2025-01-01..2025-02-28",
      comparison: "2024-01-01..2024-02-28",
    });
  });

  it("maps a whole leap February to whole Februaries", () => {
    const february: DateRangeValue = { operator: "is", unit: "month", values: ["2024-02-01"] };
    expect(compare(february, "previous_period")).toEqual({
      current: "2024-02-01..2024-02-29",
      comparison: "2024-01-01..2024-01-31",
    });
    expect(compare(february, "same_period_last_year")).toEqual({
      current: "2024-02-01..2024-02-29",
      comparison: "2023-02-01..2023-02-28",
    });
    const leapDay: DateRangeValue = { operator: "between", start: "2024-02-29", end: "2024-02-29" };
    expect(compare(leapDay, "same_period_last_year")).toEqual({
      current: "2024-02-29..2024-02-29",
      comparison: "2023-02-28..2023-02-28",
    });
  });

  it("keeps February 28 when a leap year's range ends on it", () => {
    const between = (start: string, end: string): DateRangeValue => ({
      operator: "between",
      start,
      end,
    });
    expect(compare(between("2024-02-01", "2024-02-28"), "same_period_last_year")).toEqual({
      current: "2024-02-01..2024-02-28",
      comparison: "2023-02-01..2023-02-28",
    });
    expect(compare(between("2024-02-28", "2024-02-28"), "same_period_last_year")).toEqual({
      current: "2024-02-28..2024-02-28",
      comparison: "2023-02-28..2023-02-28",
    });
    expect(compare(month, "same_period_last_year", "2028-02-29")).toEqual({
      current: "2028-02-01..2028-02-28",
      comparison: "2027-02-01..2027-02-28",
    });
    // The year after, a whole February still compares with all 29 days.
    expect(compare(between("2025-02-01", "2025-02-28"), "same_period_last_year")).toEqual({
      current: "2025-02-01..2025-02-28",
      comparison: "2024-02-01..2024-02-29",
    });
  });

  it("starts weeks on the client's week start", () => {
    const week: DateRangeValue = { operator: "in_current", unit: "week" };
    expect(compare(week, "previous_period", TODAY, "sunday")).toEqual({
      current: "2026-11-15..2026-11-17",
      comparison: "2026-11-08..2026-11-10",
    });
    const lastWeek: DateRangeValue = {
      operator: "in_last",
      count: 1,
      unit: "week",
      completed: true,
    };
    expect(compare(lastWeek, "previous_period", TODAY, "sunday")).toEqual({
      current: "2026-11-08..2026-11-14",
      comparison: "2026-11-01..2026-11-07",
    });
  });

  it("has no comparison on the first day of a period or for a future range", () => {
    const reason = "The range has no full day before today, so there is nothing to compare yet.";
    expect(compare(month, "previous_period", "2026-11-01")).toEqual({ ok: false, reason });
    const next: DateRangeValue = { operator: "in_next", count: 7, unit: "day" };
    expect(compare(next, "same_period_last_year")).toEqual({ ok: false, reason });
  });

  it.each<[DateRangeValue, string]>([
    [
      { operator: "not_in_last", count: 7, unit: "day" },
      "A range that leaves dates out has no comparison.",
    ],
    [{ operator: "is_null" }, "A check for empty dates has no comparison."],
    [{ operator: "before", date: "2026-11-01" }, "A range with an open end has no comparison."],
    [{ operator: "after", date: "2026-11-01" }, "A range with an open end has no comparison."],
    [
      { operator: "is", unit: "month", values: ["2026-08-01", "2026-10-01"] },
      "Periods with gaps between them have no comparison.",
    ],
  ])("says why %j has no comparison", (value, reason) => {
    expect(compare(value, "previous_period")).toEqual({ ok: false, reason });
  });
});

describe("inputDates", () => {
  it("cuts a compared range at yesterday, and leaves the rest as they resolve", () => {
    const span = (value: DateRangeValue) => {
      const dates = inputDates(value, TODAY, "monday");
      return "spans" in dates ? dates.spans.map(periodOf) : dates;
    };
    expect(span({ ...month, compare: "previous_period" })).toEqual([
      { first: "2026-11-01", last: "2026-11-17" },
    ]);
    expect(span(month)).toEqual([{ first: "2026-11-01", last: "2026-11-18" }]);
    expect(span({ operator: "after", date: "2026-11-01", compare: "previous_period" })).toEqual([
      { first: "2026-11-02", last: null },
    ]);
  });
});
