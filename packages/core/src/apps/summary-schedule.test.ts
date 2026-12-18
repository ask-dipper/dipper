import { describe, expect, it } from "bun:test";
import { summaryDue } from "./summary-schedule.ts";

const timezone = "America/New_York";
const friday = "2026-10-30T13:30:00Z";
const sunday = new Date("2026-11-01T13:00:00Z");

describe("summary refreshes on the workspace clock", () => {
  it("counts calendar days across month boundaries and daylight saving", () => {
    const days = { kind: "interval", unit: "days", every: 2, time: "08:00" } as const;
    expect(summaryDue(days, friday, timezone, new Date(sunday.getTime() - 1))).toBe(false);
    expect(summaryDue(days, friday, timezone, sunday)).toBe(true);
    expect(summaryDue({ ...days, every: 3 }, friday, timezone, sunday)).toBe(false);
  });
  it("runs on the chosen weekday and minute, not on every visit that day", () => {
    const weekly = { kind: "weekly", weekday: 0, time: "08:00" } as const;
    expect(summaryDue(weekly, friday, timezone, sunday)).toBe(true);
    expect(summaryDue({ ...weekly, weekday: 1 }, friday, timezone, sunday)).toBe(false);
    expect(
      summaryDue(weekly, sunday.toISOString(), timezone, new Date("2026-11-01T14:00:00Z")),
    ).toBe(false);
    expect(summaryDue({ kind: "daily", time: "09:30" }, friday, timezone, sunday)).toBe(true);
  });
  it("counts elapsed hours and leaves manual summaries alone", () => {
    const hours = { kind: "interval", unit: "hours", every: 2 } as const;
    expect(summaryDue(hours, friday, timezone, new Date("2026-10-30T15:29:59Z"))).toBe(false);
    expect(summaryDue(hours, friday, timezone, new Date("2026-10-30T15:30:00Z"))).toBe(true);
    expect(summaryDue({ kind: "manual" }, friday, timezone, sunday)).toBe(false);
  });
});
