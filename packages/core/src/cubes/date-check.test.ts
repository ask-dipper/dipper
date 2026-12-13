import { describe, expect, it } from "bun:test";
import { behindUtc } from "./date-check.ts";

describe("behindUtc", () => {
  it("is true where midnight UTC falls on the day before, for all or part of the year", () => {
    expect(behindUtc("America/Los_Angeles")).toBe(true);
    expect(behindUtc("America/New_York")).toBe(true);
    // Behind UTC only in its winter.
    expect(behindUtc("Atlantic/Azores")).toBe(true);
  });

  it("is false at UTC and east of it", () => {
    expect(behindUtc("UTC")).toBe(false);
    expect(behindUtc("Europe/London")).toBe(false);
    expect(behindUtc("Asia/Tokyo")).toBe(false);
  });
});
