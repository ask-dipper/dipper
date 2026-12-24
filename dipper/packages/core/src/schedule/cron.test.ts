import { describe, expect, it } from "bun:test";
import {
  dueSince,
  inQuiet,
  isIntraday,
  lastDue,
  LOOKBACK_MS,
  nextRun,
  oneOffDue,
  parseCron,
  parseInstant,
  readableCron,
} from "./cron.ts";

const NY = "America/New_York";

/** The newest time the schedule was due, as an ISO instant. */
function due(schedule: string, now: string, since: string, timezone = NY): string | undefined {
  const at = lastDue(parseCron(schedule), timezone, { now: new Date(now), since: new Date(since) });
  return at?.toISOString();
}

describe("parseCron", () => {
  it("reads lists, ranges, steps, and names", () => {
    const cron = parseCron(" 30 9-17/4,20 1,15 jan-mar MON-fri ");
    expect(cron.minute).toBe(30);
    expect([...cron.hours]).toEqual([9, 13, 17, 20]);
    expect([...(cron.days ?? [])]).toEqual([1, 15]);
    expect([...cron.months]).toEqual([1, 2, 3]);
    expect([...(cron.weekdays ?? [])]).toEqual([1, 2, 3, 4, 5]);
    expect(parseCron("0 9 * * 7").weekdays).toEqual(new Set([0]));
    expect(parseCron("0 * * * *").days).toBeNull();
  });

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

  it("says whether a schedule runs more than once a day", () => {
    expect(isIntraday(parseCron("0 * * * *"))).toBe(true);
    expect(isIntraday(parseCron("0 9,15 * * *"))).toBe(true);
    expect(isIntraday(parseCron("0 9 * * *"))).toBe(false);
  });
});

describe("lastDue", () => {
  // Nov 18, 2026 is a Wednesday, and New York is five hours behind UTC.
  it("finds the schedule's newest time in the client's time zone", () => {
    expect(due("0 9 * * *", "2026-11-18T14:00:00Z", "2026-11-17T14:00:00Z")).toBe(
      "2026-11-18T14:00:00.000Z",
    );
    expect(due("0 9 * * *", "2026-11-18T13:59:59Z", "2026-11-17T14:00:00Z")).toBeUndefined();
    expect(due("15 * * * *", "2026-11-18T14:20:30Z", "2026-11-18T12:00:00Z")).toBe(
      "2026-11-18T14:15:00.000Z",
    );
  });

  it("finds a time only once, after the alert last ran", () => {
    expect(due("0 9 * * *", "2026-11-18T16:00:00Z", "2026-11-18T14:00:00Z")).toBeUndefined();
    expect(due("0 9 * * *", "2026-11-18T16:00:00Z", "2026-11-18T13:59:00Z")).toBe(
      "2026-11-18T14:00:00.000Z",
    );
  });

  it("follows days of the week, days of the month, and months", () => {
    // Weekdays only: on Sunday the newest time is Friday's.
    expect(due("0 9 * * 1-5", "2026-11-22T20:00:00Z", "2026-11-18T20:00:00Z")).toBe(
      "2026-11-20T14:00:00.000Z",
    );
    // The 1st or a Monday, as cron reads both day fields.
    expect(due("0 9 1 * 1", "2026-11-18T20:00:00Z", "2026-11-12T00:00:00Z")).toBe(
      "2026-11-16T14:00:00.000Z",
    );
    expect(due("0 9 * 12 *", "2026-11-18T20:00:00Z", "2026-11-12T00:00:00Z")).toBeUndefined();
  });

  it("looks back a week at most", () => {
    expect(due("0 9 1 * *", "2026-11-18T20:00:00Z", "2026-10-01T00:00:00Z")).toBeUndefined();
    expect(due("0 9 12 * *", "2026-11-18T20:00:00Z", "2026-10-01T00:00:00Z")).toBe(
      "2026-11-12T14:00:00.000Z",
    );
  });

  it("follows a time zone a half hour off, and the change of clocks", () => {
    expect(due("0 9 * * *", "2026-11-18T05:00:00Z", "2026-11-17T05:00:00Z", "Asia/Kolkata")).toBe(
      "2026-11-18T03:30:00.000Z",
    );
    // Clocks went back on Nov 1, 2026: 9:00 AM is 13:00 UTC before and 14:00 UTC after.
    expect(due("0 9 * * *", "2026-10-31T20:00:00Z", "2026-10-30T20:00:00Z")).toBe(
      "2026-10-31T13:00:00.000Z",
    );
    expect(due("0 9 * * *", "2026-11-01T20:00:00Z", "2026-10-31T20:00:00Z")).toBe(
      "2026-11-01T14:00:00.000Z",
    );
  });
});

describe("lastDue when the clocks change", () => {
  it("skips a time the clocks jump over, and runs one they repeat both times", () => {
    // Clocks went forward on Mar 8, 2026: there was no 2:30 AM.
    expect(due("30 2 * * *", "2026-03-08T20:00:00Z", "2026-03-07T20:00:00Z")).toBeUndefined();
    // Clocks went back on Nov 1, 2026: 1:30 AM came at 05:30 UTC and again at 06:30 UTC.
    expect(due("30 1 * * *", "2026-11-01T05:45:00Z", "2026-10-31T20:00:00Z")).toBe(
      "2026-11-01T05:30:00.000Z",
    );
    expect(due("30 1 * * *", "2026-11-01T06:45:00Z", "2026-11-01T05:30:00Z")).toBe(
      "2026-11-01T06:30:00.000Z",
    );
  });
});

describe("inQuiet", () => {
  const overnight = { start: "22:00", end: "06:00" };
  it.each([
    ["2026-11-18T02:59:00Z", false], // 9:59 PM
    ["2026-11-18T03:00:00Z", true], // 10:00 PM
    ["2026-11-18T10:59:00Z", true], // 5:59 AM
    ["2026-11-18T11:00:00Z", false], // 6:00 AM
  ])("says whether %s is in a quiet period over midnight", (now, quiet) => {
    expect(inQuiet(overnight, NY, new Date(now))).toBe(quiet);
  });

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
  it("reads a schedule, and gives nothing for one Dipper can't read", () => {
    expect(readableCron("0 6 * * *")).toEqual(parseCron("0 6 * * *"));
    expect(readableCron("every morning")).toBeUndefined();
  });

  it("counts times as due from the last run or the last change, whichever is later", () => {
    const changed = "2026-11-10T12:00:00.000Z";
    expect(dueSince({ updatedAt: changed, lastRun: null }).toISOString()).toBe(changed);
    const ran = { at: "2026-11-11T06:00:00.000Z" };
    expect(dueSince({ updatedAt: changed, lastRun: ran }).toISOString()).toBe(ran.at);
    const earlier = { at: "2026-11-09T06:00:00.000Z" };
    expect(dueSince({ updatedAt: changed, lastRun: earlier }).toISOString()).toBe(changed);
  });
});

describe("nextRun", () => {
  /** The schedule's next three runs in New York after the instant. */
  function upcoming(schedule: string, after: string): string[] {
    const cron = parseCron(schedule);
    const runs: string[] = [];
    let at: Date | undefined = new Date(after);
    while (runs.length < 3) {
      at = nextRun(cron, { timezone: NY }, at);
      if (at === undefined) {
        break;
      }
      runs.push(at.toISOString());
    }
    return runs;
  }

  it.each([
    ["30 2 * * *", ["2026-03-07T07:30", "2026-03-09T06:30", "2026-03-10T06:30"]],
    ["0 2 * * *", ["2026-03-07T07:00", "2026-03-09T06:00", "2026-03-10T06:00"]],
    ["30 2 * * 0", ["2026-03-15T06:30", "2026-03-22T06:30", "2026-03-29T06:30"]],
  ])("leaves out the time of %s that clocks going forward skip", (schedule, runs) => {
    expect(upcoming(schedule, "2026-03-07T05:00:00Z")).toEqual(runs.map((at) => `${at}:00.000Z`));
  });

  it("lists a time twice when clocks going back repeat it", () => {
    expect(upcoming("30 1 * * *", "2026-11-01T04:00:00Z")).toEqual([
      "2026-11-01T05:30:00.000Z",
      "2026-11-01T06:30:00.000Z",
      "2026-11-02T06:30:00.000Z",
    ]);
  });

  it.each(["30 1 * * *", "30 2 * * *", "0 2 * * *", "15 * * * *", "30 1,2,3 * * *"])(
    "lists exactly the times %s is due around both clock changes",
    (schedule) => {
      for (const start of ["2026-03-07T12:00:00Z", "2026-10-31T12:00:00Z"]) {
        const first = Date.parse(start);
        // Every quarter of an hour, which each of these schedules runs on.
        const quarters = Array.from({ length: 30 * 4 }, (_, quarter) => first + quarter * 900_000);
        const ran = quarters.filter(
          (at) =>
            due(schedule, new Date(at).toISOString(), new Date(at - 1).toISOString()) !== undefined,
        );
        const listed: number[] = [];
        let at = nextRun(parseCron(schedule), { timezone: NY }, new Date(first - 1));
        while (at !== undefined && at.getTime() <= (quarters.at(-1) ?? 0)) {
          listed.push(at.getTime());
          at = nextRun(parseCron(schedule), { timezone: NY }, at);
        }
        expect(listed).toEqual(ran);
      }
    },
  );
});
