import { describe, expect, it } from "bun:test";
import { possibleStarts, validateCalendar } from "./calendar-times.ts";
import { baseWindow, type Calendar } from "./calendar.ts";

const base = { zone: "America/New_York", cron: "7 * * * *" };
function next(value: Calendar, start: string, count = 3): string[] {
  return possibleStarts({ ...base, value }, new Date(start), count);
}

describe("wall-clock load times", () => {
  it("matches combined weekday windows, dates off, and a pause ending at a tick", () => {
    const value = {
      rules: [
        { start: "08:17", end: "17:00", everyMinutes: 240, weekdays: [1, 2, 3, 4, 5] },
        { start: "18:00", weekdays: [1, 2, 3, 4, 5] },
      ],
      except: ["2026-12-25"],
      pauseUntil: "2026-12-24T21:17:00Z",
    };
    expect(next(value, "2026-12-21T11:00:00Z")).toEqual([
      "2026-12-24T21:17:00.000Z",
      "2026-12-24T23:00:00.000Z",
      "2026-12-28T13:17:00.000Z",
    ]);
  });

  it("skips missing minutes and takes the second occurrence of a repeated minute", () => {
    expect(next({ rules: [{ start: "02:30" }] }, "2026-03-07T12:00:00Z", 1)).toEqual([
      "2026-03-09T06:30:00.000Z",
    ]);
    expect(next({ rules: [{ start: "01:30" }] }, "2026-10-31T12:00:00Z", 1)).toEqual([
      "2026-11-01T06:30:00.000Z",
    ]);
  });

  it("keeps the native daily and weekly spring start after a temporary pause", () => {
    const value = { pauseUntil: "2026-03-08T06:30:00Z" };
    const now = new Date("2026-03-08T06:00:00Z");
    for (const cron of ["30 2 * * *", "30 2 * * 0"]) {
      expect(possibleStarts({ ...base, cron, value }, now, 1)).toEqual([
        "2026-03-08T07:00:00.000Z",
      ]);
    }
  });

  it("keeps both hourly preset ticks through a fall clock change after a hold", () => {
    expect(next({ pauseUntil: "2026-11-01T05:00:00Z" }, "2026-11-01T04:59:00Z", 3)).toEqual([
      "2026-11-01T05:07:00.000Z",
      "2026-11-01T06:07:00.000Z",
      "2026-11-01T07:07:00.000Z",
    ]);
  });

  it("keeps elapsed hourly ticks across a half-hour rollback during a hold", () => {
    const timing = {
      zone: "Australia/Lord_Howe",
      cron: "7 * * * *",
      value: { pauseUntil: "2026-04-04T14:55:00Z" },
    };
    expect(possibleStarts(timing, new Date("2026-04-04T14:54:00Z"), 3)).toEqual([
      "2026-04-04T15:07:00.000Z",
      "2026-04-04T16:07:00.000Z",
      "2026-04-04T17:07:00.000Z",
    ]);
  });

  it("finds the later folded start even when its unshifted rule was yesterday", () => {
    const shifted = { rules: [{ start: "23:40" }], offsetMinutes: 90 };
    expect(next(shifted, "2026-11-01T05:50:00Z", 2)).toEqual([
      "2026-11-01T06:10:00.000Z",
      "2026-11-02T06:10:00.000Z",
    ]);
  });

  it("shifts a monthly start through midnight, skipping months with no 31st", () => {
    expect(
      next(
        { rules: [{ start: "23:15", monthDay: 31 }], offsetMinutes: 120 },
        "2026-01-01T00:00Z",
        3,
      ),
    ).toEqual(["2026-01-01T06:15:00.000Z", "2026-02-01T06:15:00.000Z", "2026-04-01T05:15:00.000Z"]);
    expect(
      next({ rules: [{ start: "00:30", monthDay: "firstWeekday" }] }, "2026-05-31T23:00Z", 1),
    ).toEqual(["2026-06-01T04:30:00.000Z"]);
  });

  it("uses Pipelines' existing offset and Sunday convention when only pausing or shifting", () => {
    expect(baseWindow("7-59/15 * * * *")).toEqual({ start: "00:07", everyMinutes: 15 });
    expect(baseWindow("19 3 * * 0")).toEqual({ start: "03:19", weekdays: [7] });
    expect(next({ pauseUntil: "2026-12-24T21:06:00Z" }, "2026-12-21T11:00:00Z", 1)).toEqual([
      "2026-12-24T21:07:00.000Z",
    ]);
  });

  it("checks the whole pattern including Sunday/Monday, month boundaries, and disabled windows", () => {
    for (const rules of [
      [
        { start: "23:57", weekdays: [7] },
        { start: "00:01", weekdays: [1] },
      ],
      [
        { start: "23:57", monthDay: 31 },
        { start: "00:01", monthDay: 1 },
      ],
      [{ start: "00:17", everyMinutes: 240 }, { start: "04:18" }],
    ]) {
      expect(() => {
        validateCalendar({ rules }, 60);
      }).toThrow("60 minutes");
    }
    expect(() => {
      validateCalendar({ rules: [{ start: "00:00" }, { start: "00:01", enabled: false }] }, 60);
    }).not.toThrow();
    expect(() => {
      validateCalendar({ except: ["2026-02-29"] }, 60);
    }).toThrow("date");
    expect(() => {
      validateCalendar({ zone: "Not/AZone" }, 60);
    }).toThrow("time zone");
    expect(() => {
      validateCalendar({ rules: [{ start: "08:00", end: "06:00", everyMinutes: 60 }] }, 60);
    }).toThrow("end");
    expect(next({ after: ["orders_load"] }, "2026-11-01T05:30:00Z")).toEqual([]);
  });
});
