import { describe, expect, it } from "bun:test";
import { addUnits, startOf } from "./calendar.ts";

describe("startOf", () => {
  it("keeps the year of a date in the first century", () => {
    expect(startOf("0026-11-18", "month", "monday")).toBe("0026-11-01");
    expect(startOf("0026-11-18", "quarter", "monday")).toBe("0026-10-01");
    expect(startOf("0026-11-18", "year", "monday")).toBe("0026-01-01");
  });

  it("starts each unit on its first day", () => {
    expect(startOf("2026-09-30", "quarter", "monday")).toBe("2026-07-01");
    expect(startOf("2026-01-01", "week", "sunday")).toBe("2025-12-28");
  });
});

describe("addUnits", () => {
  it("takes the month's last day when it has no such day", () => {
    expect(addUnits("2024-02-29", -1, "year")).toBe("2023-02-28");
    expect(addUnits("2026-11-30", 1, "quarter")).toBe("2027-02-28");
  });
});
