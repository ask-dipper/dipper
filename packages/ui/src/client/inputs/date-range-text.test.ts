import type { DateRangeValue, Unit } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { datesText, periodName, ruleText } from "./date-range-text.ts";

// November 18, 2026 is a Wednesday.
const TODAY = "2026-11-18";

describe("ruleText", () => {
  it.each<[DateRangeValue | null, string]>([
    [null, "All dates"],
    [
      { operator: "in_last", count: 8, unit: "week", completed: true, compare: "previous_period" },
      "Last 8 completed weeks",
    ],
    [{ operator: "not_in_last", count: 1, unit: "day" }, "Not the last 1 day"],
    [{ operator: "in_current", unit: "month" }, "Month to date"],
    [{ operator: "not_in_current", unit: "day" }, "Not today"],
    [{ operator: "is", unit: "month", values: ["2026-09-01", "2026-10-01"] }, "Sep 2026, Oct 2026"],
    [
      { operator: "is_not", unit: "quarter", values: ["2026-01-01", "2026-04-01", "2026-10-01"] },
      "Not 3 quarters",
    ],
    [
      { operator: "on_or_after", date: "2026-10-01", compare: "same_period_last_year" },
      "On or after Oct 1, 2026",
    ],
    [{ operator: "between", start: "2026-09-14", end: "2026-10-09" }, "Sep 14 – Oct 9, 2026"],
    [{ operator: "is_null" }, "Is empty"],
  ])(
    "names %j on its pill, and leaves the dates and comparison to the open form",
    (value, text) => {
      expect(ruleText(value)).toBe(text);
    },
  );
});

describe("datesText", () => {
  it("gives the exact dates a rule covers", () => {
    expect(datesText(null, TODAY, "monday")).toBe("All dates");
    expect(datesText({ operator: "after", date: "2026-11-03" }, TODAY, "monday")).toBe(
      "From Nov 4, 2026",
    );
    expect(datesText({ operator: "is_not_null" }, TODAY, "monday")).toBe("Any date");
    expect(
      datesText(
        {
          operator: "in_last",
          count: 8,
          unit: "week",
          completed: true,
          compare: "previous_period",
        },
        TODAY,
        "monday",
      ),
    ).toBe("Sep 21 – Nov 15, 2026");
    expect(datesText({ operator: "in_current", unit: "month" }, TODAY, "monday")).toBe(
      "Nov 1 – 18, 2026",
    );
    expect(datesText({ operator: "not_in_current", unit: "day" }, TODAY, "monday")).toBe(
      "Outside Nov 18, 2026",
    );
    expect(
      datesText(
        { operator: "is_not", unit: "quarter", values: ["2026-01-01", "2026-04-01", "2026-10-01"] },
        TODAY,
        "monday",
      ),
    ).toBe("Outside Jan 1 – Jun 30, 2026, Oct 1 – Dec 31, 2026");
  });
});

describe("periodName", () => {
  it.each<[Unit, string, string]>([
    ["day", "2026-11-03", "Nov 3, 2026"],
    ["week", "2026-11-02", "Week of Nov 2, 2026"],
    ["month", "2026-11-01", "Nov 2026"],
    ["quarter", "2026-10-01", "Q4 2026"],
    ["year", "2026-01-01", "2026"],
  ])("names a %s for its chip", (unit, first, name) => {
    expect(periodName(first, unit)).toBe(name);
  });
});
