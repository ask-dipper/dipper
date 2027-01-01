import { describe, expect, it } from "bun:test";
import { dueSince, inQuiet, LOOKBACK_MS, oneOffDue, parseCron, parseInstant } from "./cron.ts";

const NY = "America/New_York";

describe("parseCron", () => {
  it.each([
    ["* * * * *", /its minute is \*/],
    ["*/15 * * * *", /its minute is \*\/15/],
    ["0,30 9 * * *", /its minute is 0,30/],
    ["0 9 * *", /it has 4 fields/],
    ["0 24 * * *", /its hour is 24/],
    ["0 9 0 * *", /its day of the month is 0/],
    ["0 9 * 13 *", /its month is 13/],
    ["0 9 * * 8", /its day of the week is 8/],
    ["0 9-5 * * *", /its hour is 9-5/],
    ["0 9/0 * * *", /its hour is 9\/0/],
    ["0 9 * * noday", /its day of the week is noday/],
    ["0 mon * * *", /its hour is mon/],
    ["0 9 L * *", /its day of the month is L/],
    ["0 9 ? * *", /its day of the month is \?/],
    ["0 9 * * 1#2", /its day of the week is 1#2/],
    ["0 9 * * 5L", /its day of the week is 5L/],
    ["0 0 9 * * *", /it has 6 fields/],
    ["@daily", /it has 1 fields/],
  ])("refuses %s", (schedule, message) => {
    expect(() => parseCron(schedule)).toThrow(message);
  });
});

describe("inQuiet", () => {
  it("reads a period within one day, and none", () => {
    const midday = { start: "12:00", end: "13:30" };
    expect(inQuiet(midday, NY, new Date("2026-11-18T17:00:00Z"))).toBe(true);
    expect(inQuiet(midday, NY, new Date("2026-11-18T18:30:00Z"))).toBe(false);
    expect(inQuiet(undefined, NY, new Date("2026-11-18T03:00:00Z"))).toBe(false);
  });
});

describe("parseInstant", () => {
  it("reads ISO 8601 instants with Z or a numeric offset", () => {
    expect(parseInstant("2026-11-19T14:00:00Z").toISOString()).toBe("2026-11-19T14:00:00.000Z");
    expect(parseInstant(" 2026-11-19T09:00:00-05:00 ").toISOString()).toBe(
      "2026-11-19T14:00:00.000Z",
    );
    expect(parseInstant("2026-11-19T09:00+00:00").toISOString()).toBe("2026-11-19T09:00:00.000Z");
  });

  it.each([
    "2026-11-19T09:00:00",
    "2026-11-19",
    "2026-02-30T12:00:00Z",
    "2026-11-19T25:00:00Z",
    "2026-11-19T09:00:00+25:00",
    "tomorrow",
  ])("refuses %s", (bad) => {
    expect(() => parseInstant(bad)).toThrow(/ISO 8601/);
  });
});

describe("oneOffDue", () => {
  const now = new Date("2026-11-18T14:00:00.000Z");

  it("distinguishes future, due, exact boundary, expired, and invalid", () => {
    expect(oneOffDue("2026-11-18T14:00:01Z", now)).toBe("future");
    expect(oneOffDue("2026-11-18T14:00:00Z", now)).toBe("due");
    expect(oneOffDue("2026-11-18T09:00:00-05:00", now)).toBe("due");
    expect(oneOffDue(new Date(now.getTime() - LOOKBACK_MS + 1).toISOString(), now)).toBe("due");
    expect(oneOffDue(new Date(now.getTime() - LOOKBACK_MS).toISOString(), now)).toBe("expired");
    expect(oneOffDue("2026-11-01T14:00:00Z", now)).toBe("expired");
    expect(oneOffDue("2026-11-18T14:00:00", now)).toBe("invalid");
    expect(oneOffDue("2026-02-30T14:00:00Z", now)).toBe("invalid");
  });
});

describe("what a scheduler asks of a schedule", () => {
  it("counts times as due from the last run or the last change, whichever is later", () => {
    const changed = "2026-11-10T12:00:00.000Z";
    expect(dueSince({ updatedAt: changed, lastRun: null }).toISOString()).toBe(changed);
    const ran = { at: "2026-11-11T06:00:00.000Z" };
    expect(dueSince({ updatedAt: changed, lastRun: ran }).toISOString()).toBe(ran.at);
    const earlier = { at: "2026-11-09T06:00:00.000Z" };
    expect(dueSince({ updatedAt: changed, lastRun: earlier }).toISOString()).toBe(changed);
  });
});
