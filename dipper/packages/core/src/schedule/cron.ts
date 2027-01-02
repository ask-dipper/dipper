// A schedule (concept/alerts.md#schedule, concept/routines.md#schedule): a five-field cron
// expression, read in the client's time zone, or a one-off ISO instant. A cron's minute is one
// number, so no schedule runs more than once an hour.
import { CronExpressionParser } from "cron-parser";
import { CommandError } from "../errors.ts";
import { DAY_MS, formatter, instantsAt, MINUTE_MS, wall } from "./local-time.ts";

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

/** The most days each month has, counting February's leap day. */
const LONGEST = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Reads a schedule somebody asks for, and gives it as it is kept. Refuses one whose day never comes
 * too, such as February 30, which would be kept and never run.
 */
export function askedCron(text: string): string {
  const { source, days, months, weekdays } = parseCron(text);
  const first = Math.min(...(days ?? [1]));
  if (weekdays === null && ![...months].some((month) => first <= (LONGEST[month - 1] ?? 0))) {
    const [, , day = "", month = ""] = source.split(" ");
    throw refused(text, `its months, ${month}, have no day ${day}.`);
  }
  return source;
}

/** Whether the schedule runs more than once a day. */
export function isIntraday(cron: Cron): boolean {
  return cron.hours.size > 1;
}

/** How far back a schedule's missed time still runs, as after the server was down. */
export const LOOKBACK_MS = 7 * DAY_MS;
/** How far ahead a schedule's next time is looked for. */
const AHEAD_MS = 366 * DAY_MS;

/** When cron names both a day of the month and a weekday, either one counts. */
function matchesDay({ months, days, weekdays }: Cron, day: Date): boolean {
  if (!months.has(day.getUTCMonth() + 1)) {
    return false;
  }
  if (days === null && weekdays === null) {
    return true;
  }
  return days?.has(day.getUTCDate()) === true || weekdays?.has(day.getUTCDay()) === true;
}

/** Visit calendar days, resolving only scheduled hours, in case an hour repeats or is skipped. */
function timeBy(cron: Cron, timezone: string, from: Date, step: "prev" | "next"): Date | undefined {
  try {
    const clock = formatter(timezone);
    const at = from.getTime();
    const firstDay = Math.floor(wall(at, clock) / DAY_MS) * DAY_MS;
    const forward = step === "next";
    const limit = forward ? AHEAD_MS : LOOKBACK_MS;
    for (let elapsed = 0; elapsed <= limit + DAY_MS; elapsed += DAY_MS) {
      const day = firstDay + (forward ? elapsed : -elapsed);
      if (!matchesDay(cron, new Date(day))) {
        continue;
      }
      const times = [...cron.hours].flatMap((hour) =>
        instantsAt(day + (hour * 60 + cron.minute) * MINUTE_MS, clock),
      );
      const eligible = times.filter((time) => (forward ? time > at : time <= at));
      if (eligible.length > 0) {
        return new Date(forward ? Math.min(...eligible) : Math.max(...eligible));
      }
    }
    return undefined;
  } catch (error) {
    if (error instanceof CommandError || error instanceof RangeError) {
      return undefined;
    }
    throw error;
  }
}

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
  const at = timeBy(cron, timezone, now, "prev");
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
  const local = new Date(wall(now.getTime(), formatter(timezone)));
  const at = local.getUTCHours() * 60 + local.getUTCMinutes();
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  return start <= end ? at >= start && at < end : at >= start || at < end;
}

/**
 * When the schedule next runs after the instant, in the time zone: its next time, or when the
 * quiet period that holds that time ends. Undefined for a schedule with no time in the next year.
 */
export function nextRun(
  cron: Cron,
  {
    timezone,
    quiet,
    since,
  }: {
    readonly timezone: string;
    readonly quiet?: Quiet | undefined;
    /** A check due since the last run or edit can still be waiting for quiet hours to end. */
    readonly since?: Date;
  },
  after: Date,
): Date | undefined {
  const alreadyDue =
    since !== undefined &&
    inQuiet(quiet, timezone, after) &&
    lastDue(cron, timezone, { now: after, since }) !== undefined;
  const next = alreadyDue
    ? new Date(Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS)
    : timeBy(cron, timezone, after, "next");
  if (next === undefined || next.getTime() > after.getTime() + AHEAD_MS) {
    return undefined;
  }
  let at = next.getTime();
  // A local day can last longer than 24 hours when the clocks go back.
  while (inQuiet(quiet, timezone, new Date(at))) {
    at += MINUTE_MS;
    if (at > next.getTime() + 2 * DAY_MS) {
      return undefined;
    }
  }
  return new Date(at);
}
