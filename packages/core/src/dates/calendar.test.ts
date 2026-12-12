import { describe, expect, it } from "bun:test";
import { addDays, addUnits, daysBetween, startOf, todayIn, weekOrigin } from "./calendar.ts";

describe("addUnits", () => {
  it.each([
    ["2026-03-31", -1, "month", "2026-02-28"],
    ["2024-03-31", -1, "month", "2024-02-29"],
    ["2024-02-29", 1, "year", "2025-02-28"],
    ["2026-11-30", -1, "quarter", "2026-08-30"],
    ["2026-12-31", 1, "day", "2027-01-01"],
    ["2026-01-01", -2, "week", "2025-12-18"],
  ] as const)("moves %s by %i %s to %s", (day, count, unit, expected) => {
    expect(addUnits(day, count, unit)).toBe(expected);
  });

  it("refuses a date past the year 9999", () => {
    expect(() => addDays("9999-12-31", 1)).toThrow("between the years 0001 and 9999");
  });
});

describe("startOf", () => {
  it.each([
    // November 18, 2026 is a Wednesday.
    ["2026-11-18", "week", "monday", "2026-11-16"],
    ["2026-11-15", "week", "sunday", "2026-11-15"],
    ["2026-11-15", "week", "monday", "2026-11-09"],
    ["2026-11-18", "month", "monday", "2026-11-01"],
    ["2026-11-18", "quarter", "monday", "2026-10-01"],
    ["2026-11-18", "year", "monday", "2026-01-01"],
  ] as const)("finds the %s %s starting on %s at %s", (day, unit, weekStart, expected) => {
    expect(startOf(day, unit, weekStart)).toBe(expected);
  });
});

describe("daysBetween", () => {
  it("counts calendar days across a daylight saving change and a leap day", () => {
    expect(daysBetween("2026-03-01", "2026-03-15")).toBe(14);
    expect(daysBetween("2024-02-28", "2024-03-01")).toBe(2);
    expect(daysBetween("2026-11-18", "2026-11-01")).toBe(-17);
  });
});

describe("todayIn", () => {
  it("reads today in the client's time zone, not UTC", () => {
    // 11:30 PM on November 18 in New York is already November 19 in UTC.
    expect(todayIn("America/New_York", new Date("2026-11-19T04:30:00Z"))).toBe("2026-11-18");
    expect(todayIn("America/New_York", new Date("2026-11-19T05:30:00Z"))).toBe("2026-11-19");
    // Daylight saving time: New York is four hours behind UTC in July.
    expect(todayIn("America/New_York", new Date("2026-07-01T03:59:00Z"))).toBe("2026-06-30");
    expect(todayIn("Asia/Tokyo", new Date("2026-11-18T16:00:00Z"))).toBe("2026-11-19");
  });
});

describe("weekOrigin", () => {
  it("names a date on the weekday", () => {
    expect(weekOrigin("monday")).toBe("2024-01-01");
    expect(weekOrigin("sunday")).toBe("2024-01-07");
    expect(weekOrigin("saturday")).toBe("2024-01-06");
  });
});
