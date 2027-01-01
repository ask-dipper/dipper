import { describe, expect, it } from "bun:test";
import { addDays, daysBetween } from "./calendar.ts";

describe("addUnits", () => {
  it("refuses a date past the year 9999", () => {
    expect(() => addDays("9999-12-31", 1)).toThrow("between the years 0001 and 9999");
  });
});

describe("daysBetween", () => {
  it("counts calendar days across a daylight saving change and a leap day", () => {
    expect(daysBetween("2026-03-01", "2026-03-15")).toBe(14);
    expect(daysBetween("2024-02-28", "2024-03-01")).toBe(2);
    expect(daysBetween("2026-11-18", "2026-11-01")).toBe(-17);
  });
});
