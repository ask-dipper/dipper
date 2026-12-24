// A schedule (concept/alerts.md#schedule, concept/routines.md#schedule): a five-field cron
// expression, read in the client's time zone, or a one-off ISO instant. A cron's minute is one
// number, so no schedule runs more than once an hour.
import { CronExpressionParser } from "cron-parser";
import { CommandError } from "../errors.ts";

/** A schedule as sets of the values each field allows. Null is a field left as `*`. */
export interface Cron {
  /** The schedule as written, with one space between fields. */
  readonly source: string;
  readonly minute: number;
  readonly hours: ReadonlySet<number>;
  readonly days: ReadonlySet<number> | null;
  readonly months: ReadonlySet<number>;
  /** 0 is Sunday. */
  readonly weekdays: ReadonlySet<number> | null;
}

interface Field {
  readonly name: string;
  readonly key: "hour" | "dayOfMonth" | "month" | "dayOfWeek";
}

const HOUR: Field = { name: "hour", key: "hour" };
const DAY: Field = { name: "day of the month", key: "dayOfMonth" };
const MONTH: Field = { name: "month", key: "month" };
const WEEKDAY: Field = { name: "day of the week", key: "dayOfWeek" };
const FIELDS = [HOUR, DAY, MONTH, WEEKDAY];

/** Numbers, names such as fri, lists, ranges, and steps: none of the library's own additions. */
const PLAIN = /^(?:[a-z]{3}|[\d*,/-])+$/i;

function refused(text: string, why: string): CommandError {
  return new CommandError(
    "invalid_input",
    `The schedule ${text} isn't one Dipper can run: ${why} A schedule is five fields, minute, hour, day of the month, month, and day of the week, such as 0 9 * * 1-5 for weekdays at 9:00 AM.`,
  );
}

/** The values a field allows, or null for one left as `*`. Read alone, so a refusal names it. */
function fieldValues(text: string, field: Field, cron: string): Set<number> | null {
  const alone = ["0", ...FIELDS.map((other) => (other === field ? text : "*"))].join(" ");
  try {
    if (!PLAIN.test(text)) {
      throw new Error(text);
    }
    const read = CronExpressionParser.parse(alone).fields[field.key];
    const values = read.values.filter((value) => typeof value === "number");
    // The library keeps Sunday as 0 and as 7.
    const days = field === WEEKDAY ? values.map((value) => value % 7) : values;
    return read.isWildcard ? null : new Set(days);
  } catch (error) {
    if (error instanceof Error) {
      throw refused(cron, `its ${field.name} is ${text}.`);
    }
    throw error;
  }
}

/** Reads a schedule. Throws a CommandError that says what is wrong with one it can't run. */
export function parseCron(text: string): Cron {
  const fields = text.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw refused(text, `it has ${String(fields.length)} fields.`);
  }
  const [minute = "", ...rest] = fields;
  if (!/^[0-5]?\d$/.test(minute)) {
    throw refused(
      text,
      `its minute is ${minute}, and it must be one number from 0 to 59, so that it runs once an hour at most.`,
    );
  }
  const [hours, days, months, weekdays] = FIELDS.map((field, index) =>
    fieldValues(rest[index] ?? "", field, text),
  );
  return {
    source: fields.join(" "),
    minute: Number(minute),
    hours: hours ?? new Set(Array.from({ length: 24 }, (_, hour) => hour)),
    days: days ?? null,
    months: months ?? new Set(Array.from({ length: 12 }, (_, month) => month + 1)),
    weekdays: weekdays ?? null,
  };
}

/** Whether the schedule runs more than once a day. */
export function isIntraday(cron: Cron): boolean {
  return cron.hours.size > 1;
}

const formats = new Map<string, Intl.DateTimeFormat>();

/** The minutes since midnight on the time zone's clock at an instant. */
function minuteOfDay(timezone: string, at: Date): number {
  const format =
    formats.get(timezone) ??
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      hour: "numeric",
      minute: "numeric",
    });
  formats.set(timezone, format);
  const parts = new Map(format.formatToParts(at).map(({ type, value }) => [type, value]));
  return Number(parts.get("hour") ?? 0) * 60 + Number(parts.get("minute") ?? 0);
}

/**
 * The schedule's time next before or after the instant, in the time zone. Undefined for a schedule
 * with no time at all, such as one on February 30.
 */
function timeBy(cron: Cron, timezone: string, from: Date, step: "prev" | "next"): Date | undefined {
  try {
    const times = CronExpressionParser.parse(cron.source, { currentDate: from, tz: timezone });
    return times[step]().toDate();
  } catch (error) {
    if (error instanceof Error) {
      return undefined;
    }
    throw error;
  }
}

const MINUTE_MS = 60_000;
/** How far back a schedule's missed time still runs, as after the server was down. */
export const LOOKBACK_MS = 7 * 24 * 60 * MINUTE_MS;

/** An ISO 8601 instant with an explicit Z or ±HH:MM offset. */
const INSTANT_PARTS =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|([+-]\d{2}):(\d{2}))$/;

function validCalendar(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function validClock(parts: RegExpExecArray): boolean {
  const [, , , , hour, minute, sec = "00", offHour, offMin] = parts;
  const offsetValid =
    offHour === undefined || (Math.abs(Number(offHour)) <= 23 && Number(offMin) <= 59);
  return Number(hour) <= 23 && Number(minute) <= 59 && Number(sec) <= 59 && offsetValid;
}

function validInstantParts(trimmed: string): boolean {
  const parts = INSTANT_PARTS.exec(trimmed);
  if (parts === null) {
    return false;
  }
  const [, year, month, day] = parts;
  return (
    validCalendar(Number(year), Number(month), Number(day)) &&
    validClock(parts) &&
    !Number.isNaN(Date.parse(trimmed))
  );
}

/** Reads a one-off ISO 8601 instant with an explicit offset or Z. */
export function parseInstant(text: string): Date {
  const trimmed = text.trim();
  if (!validInstantParts(trimmed)) {
    throw new CommandError(
      "invalid_input",
      `The time ${text} isn't a valid ISO 8601 timestamp with a time zone offset or Z, such as 2026-11-19T09:00:00-05:00.`,
    );
  }
  return new Date(trimmed);
}

/** Whether a one-off timestamp is in the future, due within the 7-day lookback, expired, or invalid. */
export function oneOffDue(runAt: string, now: Date): "future" | "due" | "expired" | "invalid" {
  const trimmed = runAt.trim();
  if (!validInstantParts(trimmed)) {
    return "invalid";
  }
  const at = Date.parse(trimmed);
  if (at > now.getTime()) {
    return "future";
  }
  return at > now.getTime() - LOOKBACK_MS ? "due" : "expired";
}

/** The schedule, or undefined for one Dipper can't read. */
export function readableCron(schedule: string): Cron | undefined {
  try {
    return parseCron(schedule);
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** What says when a scheduled thing, such as an alert or a routine, last ran or was changed. */
interface Scheduled {
  readonly updatedAt: string;
  readonly lastRun: { readonly at: string } | null;
}

/** The instant the thing last ran or was changed, after which its schedule's times are due. */
export function dueSince({ updatedAt, lastRun }: Scheduled): Date {
  const times = [updatedAt, lastRun?.at ?? updatedAt].map((at) => new Date(at).getTime());
  return new Date(Math.max(...times));
}

/**
 * The schedule's newest time after `since` and up to `now`, in the time zone, or undefined when
 * it has none in the last week. An alert whose time passed while nothing could run it, as in the
 * quiet period, is found here once, however many of its times passed.
 */
export function lastDue(
  cron: Cron,
  timezone: string,
  { now, since }: { readonly now: Date; readonly since: Date },
): Date | undefined {
  const earliest = Math.max(since.getTime(), now.getTime() - LOOKBACK_MS);
  // A time at `now` itself counts, and the library looks strictly before.
  const at = timeBy(cron, timezone, new Date(now.getTime() + 1), "prev");
  return at !== undefined && at.getTime() > earliest ? at : undefined;
}

/** A time of day in the client's time zone, such as 22:00. */
export interface Quiet {
  readonly start: string;
  readonly end: string;
}

function minutesOf(time: string): number {
  const [hours = "0", minutes = "0"] = time.split(":");
  return Number(hours) * 60 + Number(minutes);
}

/**
 * Whether the instant falls in the workspace's quiet period, when no check runs
 * (concept/alerts.md#schedule). A period whose start is after its end runs over midnight.
 */
export function inQuiet(quiet: Quiet | undefined, timezone: string, now: Date): boolean {
  if (quiet === undefined) {
    return false;
  }
  const at = minuteOfDay(timezone, now);
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  return start <= end ? at >= start && at < end : at >= start || at < end;
}

/** How far ahead a schedule's next time is looked for. */
const AHEAD_MS = 366 * 24 * 60 * MINUTE_MS;

/**
 * The first time after the instant that `lastDue` finds. The library's own next time can be one
 * that clocks going forward skip, and leaves out the second of one that clocks going back repeat.
 * Its times before an instant have neither fault, so each next time is checked by stepping back.
 */
function nextDue(cron: Cron, timezone: string, after: Date): Date | undefined {
  const latest = after.getTime() + AHEAD_MS;
  let next = timeBy(cron, timezone, after, "next");
  while (next !== undefined && next.getTime() <= latest) {
    let due: Date | undefined;
    let at = timeBy(cron, timezone, new Date(next.getTime() + 1), "prev");
    while (at !== undefined && at > after) {
      due = at;
      at = timeBy(cron, timezone, at, "prev");
    }
    if (due !== undefined) {
      return due;
    }
    next = timeBy(cron, timezone, next, "next");
  }
  return undefined;
}

/**
 * When the schedule next runs after the instant, in the time zone: its next time, or when the
 * quiet period that holds that time ends. Undefined for a schedule with no time in the next year.
 */
export function nextRun(
  cron: Cron,
  { timezone, quiet }: { readonly timezone: string; readonly quiet?: Quiet | undefined },
  after: Date,
): Date | undefined {
  const next = nextDue(cron, timezone, after);
  if (next === undefined) {
    return undefined;
  }
  let at = next.getTime();
  // A whole day of quiet would never end, and the settings allow no such period.
  for (let held = 0; held < 24 * 60 && inQuiet(quiet, timezone, new Date(at)); held += 1) {
    at += MINUTE_MS;
  }
  return new Date(at);
}
