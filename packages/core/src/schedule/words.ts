// An alert's schedule in words (concept/alerts.md#schedule), such as "Weekdays at 9:00 AM", so
// every surface shows what a cron expression means. A schedule the words don't cover is shown as
// written.
import { formatDateTime } from "@dipper/contracts";
import { listed } from "../listed.ts";
import { clockTime } from "./clock.ts";
import { parseCron, type Cron } from "./cron.ts";

const DAY_NAMES = [
  "Sundays",
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
];

/** Such as 1st, 2nd, 23rd. */
function ordinal(day: number): string {
  const ends = ["th", "st", "nd", "rd"];
  const tens = day % 100;
  return `${String(day)}${ends[(tens - 20) % 10] ?? ends[tens] ?? "th"}`;
}

const sorted = (values: ReadonlySet<number>): number[] => [...values].toSorted((a, b) => a - b);

/** The days the schedule runs on, or undefined when the words don't cover them. */
function daysOf({ days, weekdays, months }: Cron): string | undefined {
  if (months.size !== 12 || (days !== null && weekdays !== null)) {
    return undefined;
  }
  if (days !== null) {
    return `On the ${listed(sorted(days).map(ordinal))} of each month`;
  }
  if (weekdays === null || weekdays.size === 7) {
    return "Daily";
  }
  const named = sorted(weekdays);
  if (named.join() === "1,2,3,4,5") {
    return "Weekdays";
  }
  return named.join() === "0,6" ? "Weekends" : listed(named.map((day) => DAY_NAMES[day] ?? ""));
}

/** The times of day the schedule runs at, or undefined when the words don't cover them. */
function timesOf({ hours, minute }: Cron): string | undefined {
  const at = sorted(hours);
  const [first = 0] = at;
  const last = at.at(-1) ?? first;
  if (at.length === 24) {
    return `every hour at :${String(minute).padStart(2, "0")}`;
  }
  if (at.length <= 4) {
    return `at ${listed(at.map((hour) => clockTime(hour, minute)))}`;
  }
  return last - first === at.length - 1
    ? `every hour from ${clockTime(first, minute)} to ${clockTime(last, minute)}`
    : undefined;
}

/** The schedule in words, in the client's time zone, or the schedule as written. */
export function scheduleInWords(schedule: string): string {
  let cron: Cron;
  try {
    cron = parseCron(schedule);
  } catch {
    // The words are for showing, and a schedule Dipper can't read shows as it is.
    return schedule;
  }
  const days = daysOf(cron);
  const times = timesOf(cron);
  if (days === undefined || times === undefined) {
    return `On the schedule ${schedule.trim()}`;
  }
  if (days === "Daily" && cron.hours.size === 24) {
    return times.charAt(0).toUpperCase() + times.slice(1);
  }
  return `${days} ${times}`;
}

/** Formats the time of day in a given time zone, such as "9:00 AM". */
function formatTimeOfDay(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

/** Formats an ISO instant in the client's time zone, such as "Nov 19, 2026, 9:00 AM". */
export function formatScheduledTime(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return iso;
  }
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return formatDateTime(format, at);
}

/** Formats a recurring routine's run divider, such as "Thursday, Nov 19 · 9:00 AM". */
export function formatRoutineDivider(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return iso;
  }
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(at);
  return `${day} · ${formatTimeOfDay(at, timezone)}`;
}

/** Formats a quiet recurring routine's divider, such as "Nov 19 · 9:00 AM · Nothing new". */
export function formatQuietRoutineDivider(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return `${iso} · Nothing new`;
  }
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
  }).format(at);
  return `${day} · ${formatTimeOfDay(at, timezone)} · Nothing new`;
}

/** A one-off schedule in words, in the client's time zone, or the timestamp as written. */
export function runAtInWords(iso: string, timezone: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : `Once on ${formatScheduledTime(iso, timezone)}`;
}
