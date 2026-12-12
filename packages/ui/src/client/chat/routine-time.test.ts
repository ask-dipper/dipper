import { describe, expect, it } from "bun:test";
import { formatNextRun } from "./routine-time.ts";

describe("formatNextRun", () => {
  const now = new Date("2026-12-04T15:00:00.000Z"); // Friday Dec 4, 10:00 AM EST
  const tz = "America/New_York";

  it("formats runs later today, tomorrow, within a week, and further out", () => {
    expect(formatNextRun("2026-12-04T20:30:00.000Z", now, tz)).toBe("Today, 3:30 PM");
    expect(formatNextRun("2026-12-05T14:00:00.000Z", now, tz)).toBe("Tomorrow, 9:00 AM");
    expect(formatNextRun("2026-12-07T14:00:00.000Z", now, tz)).toBe("Mon, 9:00 AM");
    expect(formatNextRun("2026-12-14T14:00:00.000Z", now, tz)).toBe("Dec 14, 9:00 AM");
    expect(formatNextRun("2027-01-04T14:00:00.000Z", now, tz)).toBe("Jan 4, 2027, 9:00 AM");
  });

  it("respects the client's timezone across UTC day boundaries", () => {
    // Dec 4 23:30 EST is Dec 5 04:30 UTC; next run Dec 5 09:00 EST is Tomorrow in New York.
    const lateEveningNy = new Date("2026-12-05T04:30:00.000Z");
    expect(formatNextRun("2026-12-05T14:00:00.000Z", lateEveningNy, tz)).toBe("Tomorrow, 9:00 AM");
    expect(formatNextRun("2026-12-05T14:00:00.000Z", lateEveningNy, "UTC")).toBe("Today, 2:00 PM");
  });

  it("falls back to the raw string for invalid timestamps", () => {
    expect(formatNextRun("not-a-date", now, tz)).toBe("not-a-date");
  });
});
