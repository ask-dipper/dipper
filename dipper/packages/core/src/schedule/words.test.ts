import { describe, expect, it } from "bun:test";
import { nextRun, parseCron } from "./cron.ts";
import {
  formatQuietRoutineDivider,
  formatRoutineDivider,
  formatScheduledTime,
  runAtInWords,
  scheduleInWords,
} from "./words.ts";

describe("scheduleInWords", () => {
  it.each([
    ["0 9 * * *", "Daily at 9:00 AM"],
    ["30 0 * * *", "Daily at 12:30 AM"],
    ["0 12 * * 1-5", "Weekdays at 12:00 PM"],
    ["0 9,15 * * *", "Daily at 9:00 AM and 3:00 PM"],
    ["15 * * * *", "Every hour at :15"],
    ["15 * * * 1-5", "Weekdays every hour at :15"],
    ["0 9-17 * * 1-5", "Weekdays every hour from 9:00 AM to 5:00 PM"],
    ["0 9 * * 0,6", "Weekends at 9:00 AM"],
    ["0 9 * * mon,wed,fri", "Mondays, Wednesdays, and Fridays at 9:00 AM"],
    ["0 9 1,15,22,23 * *", "On the 1st, 15th, 22nd, and 23rd of each month at 9:00 AM"],
    ["0 9 11,12,13 * *", "On the 11th, 12th, and 13th of each month at 9:00 AM"],
  ])("reads %s as %s", (schedule, words) => {
    expect(scheduleInWords(schedule)).toBe(words);
  });

  it("shows a schedule the words don't cover as written", () => {
    expect(scheduleInWords("0 9 1 * 1")).toBe("On the schedule 0 9 1 * 1");
    expect(scheduleInWords("0 9 * 1-3 *")).toBe("On the schedule 0 9 * 1-3 *");
    expect(scheduleInWords("0 1,3,5,7,9 * * *")).toBe("On the schedule 0 1,3,5,7,9 * * *");
    expect(scheduleInWords("*/5 * * * *")).toBe("*/5 * * * *");
  });
});

describe("nextRun", () => {
  const NY = "America/New_York";
  const next = (schedule: string, after: string, quiet?: { start: string; end: string }) =>
    nextRun(parseCron(schedule), { timezone: NY, quiet }, new Date(after))?.toISOString();

  it("finds the schedule's next time after the instant", () => {
    expect(next("0 9 * * *", "2026-11-18T13:59:00Z")).toBe("2026-11-18T14:00:00.000Z");
    expect(next("0 9 * * *", "2026-11-18T14:00:00Z")).toBe("2026-11-19T14:00:00.000Z");
    expect(next("15 * * * *", "2026-11-18T14:20:30Z")).toBe("2026-11-18T15:15:00.000Z");
    // The next Monday after a Wednesday.
    expect(next("0 9 * * 1", "2026-11-18T14:20:00Z")).toBe("2026-11-23T14:00:00.000Z");
  });

  it("skips missing clock times, including when the next hour also runs", () => {
    const before = "2026-03-08T06:00:00Z";
    expect(next("30 2 * * *", before)).toBe("2026-03-09T06:30:00.000Z");
    expect(next("30 2,3 * * *", before)).toBe("2026-03-08T07:30:00.000Z");
  });

  it("shows both occurrences of a repeated clock time and then moves on", () => {
    const daily = "30 1 * * *";
    expect(next(daily, "2026-11-01T05:00:00Z")).toBe("2026-11-01T05:30:00.000Z");
    expect(next(daily, "2026-11-01T05:30:00Z")).toBe("2026-11-01T06:30:00.000Z");
    expect(next(daily, "2026-11-01T05:45:00Z")).toBe("2026-11-01T06:30:00.000Z");
    expect(next(daily, "2026-11-01T06:30:00Z")).toBe("2026-11-02T06:30:00.000Z");
  });

  it("handles half-hour clock changes", () => {
    const settings = { timezone: "Australia/Lord_Howe" };
    const after = new Date("2026-04-04T14:50:00Z");
    expect(nextRun(parseCron("45 1 * * *"), settings, after)?.toISOString()).toBe(
      "2026-04-04T15:15:00.000Z",
    );
    const before = new Date("2026-10-03T15:00:00Z");
    expect(nextRun(parseCron("15 2 * * *"), settings, before)?.toISOString()).toBe(
      "2026-10-04T15:15:00.000Z",
    );
  });

  it("says when a quiet period that holds the time ends", () => {
    const quiet = { start: "22:00", end: "06:00" };
    expect(next("0 5 * * *", "2026-11-18T14:00:00Z", quiet)).toBe("2026-11-19T11:00:00.000Z");
    expect(next("0 9 * * *", "2026-11-18T13:00:00Z", quiet)).toBe("2026-11-18T14:00:00.000Z");
  });

  it("waits through the extra hour when the quiet period spans a rollback", () => {
    const quiet = { start: "00:30", end: "00:15" };
    expect(next("30 0 * * *", "2026-11-01T04:00:00Z", quiet)).toBe("2026-11-02T05:15:00.000Z");
  });

  it("checks a leap day against the one-year limit in the client's time zone", () => {
    expect(next("0 9 29 2 *", "2027-02-28T13:59:59Z")).toBeUndefined();
    expect(next("0 9 29 2 *", "2027-02-28T14:00:00Z")).toBe("2028-02-29T14:00:00.000Z");
  });

  it("finds none for a day that doesn't come within a year", () => {
    expect(next("0 9 30 2 *", "2026-11-18T14:00:00Z")).toBeUndefined();
  });
});

describe("formatScheduledTime and runAtInWords", () => {
  it("formats an instant in the client's time zone", () => {
    expect(formatScheduledTime("2026-11-19T14:00:00.000Z", "America/New_York")).toBe(
      "Nov 19, 2026, 9:00 AM",
    );
    expect(formatScheduledTime("2026-11-19T14:00:00.000Z", "America/Los_Angeles")).toBe(
      "Nov 19, 2026, 6:00 AM",
    );
    expect(runAtInWords("2026-11-19T14:00:00.000Z", "America/New_York")).toBe(
      "Once on Nov 19, 2026, 9:00 AM",
    );
  });

  it("falls back to the raw string when unreadable", () => {
    expect(formatScheduledTime("not-a-date", "America/New_York")).toBe("not-a-date");
    expect(runAtInWords("not-a-date", "America/New_York")).toBe("not-a-date");
  });

  it("formats recurring and quiet routine dividers in the client's time zone", () => {
    expect(formatRoutineDivider("2026-11-19T14:00:00.000Z", "America/New_York")).toBe(
      "Thursday, Nov 19 · 9:00 AM",
    );
    expect(formatRoutineDivider("2026-11-19T14:00:00.000Z", "America/Los_Angeles")).toBe(
      "Thursday, Nov 19 · 6:00 AM",
    );
    expect(formatQuietRoutineDivider("2026-11-19T14:00:00.000Z", "America/New_York")).toBe(
      "Nov 19 · 9:00 AM · Nothing new",
    );
    expect(formatRoutineDivider("not-a-date", "America/New_York")).toBe("not-a-date");
    expect(formatQuietRoutineDivider("not-a-date", "America/New_York")).toBe(
      "not-a-date · Nothing new",
    );
  });
});
