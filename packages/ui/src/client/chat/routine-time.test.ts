import { describe, expect, it } from "bun:test";
import { formatNextRun } from "./routine-time.ts";

const NOW = new Date("2026-12-10T15:00:00Z");
const ZONE = "America/Denver";

describe("formatNextRun", () => {
  it("writes the day and time in the client's time zone", () => {
    expect(formatNextRun("2026-12-10T16:00:00Z", NOW, ZONE)).toBe("Today, 9:00 AM");
    expect(formatNextRun("2026-12-11T16:00:00Z", NOW, ZONE)).toBe("Tomorrow, 9:00 AM");
    expect(formatNextRun("2026-12-14T16:00:00Z", NOW, ZONE)).toBe("Mon, 9:00 AM");
    expect(formatNextRun("2026-12-24T23:30:00Z", NOW, ZONE)).toBe("Dec 24, 4:30 PM");
  });
});
