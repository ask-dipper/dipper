// Work in local calendar minutes, not elapsed UTC milliseconds. These tests and
// Pipelines' test_calendar.py cover the same day and lane boundary cases.
import { CommandError } from "../errors.ts";
import { parseInstant } from "../schedule/cron.ts";
import { baseWindow, type Calendar, type CalendarTiming, type CalendarWindow } from "./calendar.ts";

const DAY = 1440;
const MINUTE = 60_000;
const invalid = (message: string) => new CommandError("invalid_input", message);

function minute(clock: string): number {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
}

function matches(rule: CalendarWindow, day: number, weekday: number): boolean {
  if (rule.enabled === false) {
    return false;
  }
  if (rule.monthDay === "firstWeekday") {
    return weekday <= 5 && (day === 1 || (day <= 3 && weekday === 1));
  }
  if (rule.monthDay !== undefined) {
    return day === rule.monthDay;
  }
  return rule.weekdays === undefined || rule.weekdays.includes(weekday);
}

function times(rules: readonly CalendarWindow[]): number[] {
  const starts = new Set<number>();
  for (const rule of rules) {
    const end = minute(rule.end ?? "24:00");
    for (let m = minute(rule.start); m < end; m += rule.everyMinutes ?? DAY) {
      starts.add(m);
    }
  }
  return [...starts].toSorted((a, b) => a - b);
}

function dayTimes(rules: readonly CalendarWindow[]) {
  const memo = new Map<string, number[]>();
  return (day: number, weekday: number) => {
    const today = rules.filter((r) => matches(r, day, weekday));
    const key = today.map((rule) => rules.indexOf(rule)).join(",");
    const cached = memo.get(key);
    if (cached) {
      return cached;
    }
    const found = times(today);
    memo.set(key, found);
    return found;
  };
}

function gapInMonth(starts: ReturnType<typeof dayTimes>, length: number, first: number): number {
  let gap = Infinity;
  let last = -Infinity;
  // Seven days into next month covers the longest minimum spacing, including Sunday to Monday.
  for (let n = 0; n < length + 7; n++) {
    for (const at of starts((n % length) + 1, ((n + first) % 7) + 1)) {
      const now = n * DAY + at;
      gap = Math.min(gap, now - last);
      last = now;
    }
  }
  return gap;
}

export function shortestGap(rules: readonly CalendarWindow[]): number {
  const starts = dayTimes(rules);
  if (rules.every((rule) => rule.monthDay === undefined)) {
    return gapInMonth(starts, 7, 0);
  }
  let gap = Infinity;
  for (let length = 28; length <= 31; length++) {
    for (let first = 0; first < 7; first++) {
      gap = Math.min(gap, gapInMonth(starts, length, first));
    }
  }
  return gap;
}

function validateRule(rule: CalendarWindow): void {
  if (rule.monthDay !== undefined && rule.weekdays !== undefined) {
    throw invalid("Pick a monthly date or weekdays, not both.");
  }
  if (
    rule.end !== undefined &&
    (rule.everyMinutes === undefined || minute(rule.start) >= minute(rule.end))
  ) {
    throw invalid(
      "A repeating window needs an end after its start. Split overnight times at midnight.",
    );
  }
}

function formatter(timeZone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    throw invalid("Choose an IANA time zone such as America/New_York or UTC.");
  }
}

function validateDates(value: Calendar): void {
  if (value.zone !== undefined) {
    if (value.zone !== "UTC" && !value.zone.includes("/")) {
      throw invalid("Use an IANA time zone, not an abbreviation.");
    }
    formatter(value.zone);
  }
  if (value.pauseUntil !== undefined) {
    parseInstant(value.pauseUntil);
  }
  for (const day of value.except ?? []) {
    const d = new Date(day);
    if (!Number.isFinite(d.getTime()) || !d.toISOString().startsWith(day)) {
      throw invalid(`Use a valid exception date instead of ${day}.`);
    }
  }
}

export function validateCalendar(value: Calendar, minimum: number): void {
  validateDates(value);
  if (value.after && (value.rules || value.offsetMinutes !== undefined || minimum > DAY)) {
    throw invalid("Run after loads instead of at fixed times, on a load that allows daily starts.");
  }
  if (value.offsetMinutes !== undefined && !value.rules) {
    throw invalid("Give the windows to shift or use shiftMinutes.");
  }
  const rules = value.rules ?? [];
  for (const rule of rules) {
    validateRule(rule);
  }
  if (shortestGap(rules) < minimum) {
    throw invalid(
      `Leave at least ${String(minimum)} minutes between starts across all active windows. Try increasing the interval or moving one of the times.`,
    );
  }
}

// The UTC value of the displayed wall clock, rounded to the minute.
function wall(instant: number, clock: Intl.DateTimeFormat): number {
  return Date.parse(`${clock.format(instant).replace(" ", "T")}:00Z`);
}

function resolve(local: number, clock: Intl.DateTimeFormat): number | undefined {
  // Test the offsets after and before the local day. The later valid instant
  // wins during a fold. Neither round-trips during a spring gap.
  for (const delta of [2, -2]) {
    const sample = local + delta * MINUTE * DAY;
    const at = local - (wall(sample, clock) - sample);
    if (wall(at, clock) === local) {
      return at;
    }
  }
  return undefined;
}

/** A datetime-local input is in the schedule's zone, never the browser's. */
export function resumeAt(text: string, zone: string): number {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/u.test(text)) {
    return parseInstant(text).getTime();
  }
  const instant = resolve(parseInstant(`${text}:00Z`).getTime(), formatter(zone));
  if (instant === undefined) {
    throw invalid(`This local time does not exist in ${zone}. Choose another time.`);
  }
  return instant;
}

function bounds(timing: CalendarTiming, now: Date) {
  const { value } = timing;
  const clock = formatter(value.zone ?? timing.zone);
  const from = Math.max(now.getTime() + 1, Date.parse(value.pauseUntil ?? "") || 0);
  const shift = (value.offsetMinutes ?? 0) * MINUTE;
  // During a fold, a later instant can have an earlier local clock. A shift
  // across midnight can put its original window on the preceding rule day.
  const first = Math.floor((wall(from, clock) - shift) / (DAY * MINUTE)) - 1;
  const excluded = new Set(value.except);
  return { clock, from, shift, first, excluded };
}

function scheduledWindows({ value, cron }: CalendarTiming) {
  const rules = value.rules ?? [baseWindow(cron)];
  // Resetting a daily or weekly preset restores Dagster's native behavior:
  // a missing local start runs at the end of the gap. Calendar windows skip it.
  const preset = Object.keys(value).every((key) => key === "pauseUntil");
  return { rules, preset };
}

function startAt(local: number, clock: Intl.DateTimeFormat, preset: boolean) {
  const instant = resolve(local, clock);
  if (instant !== undefined || !preset) {
    return instant;
  }
  for (let i = 1; i <= DAY; i++) {
    const later = resolve(local + i * MINUTE, clock);
    if (later !== undefined) {
      return later;
    }
  }
  return undefined;
}

/** Native sub-daily presets run in both folds, in elapsed-time order.
 * Walking real minutes also handles half-hour offset changes. */
function intervalStarts(
  timing: CalendarTiming,
  now: Date,
  count: number,
  start: string,
  every: number,
): string[] {
  const { clock, from } = bounds(timing, now);
  const first = Math.ceil(from / MINUTE) * MINUTE;
  const offset = minute(start);
  const found: string[] = [];
  const limit = first + (count + 1) * DAY * MINUTE;
  for (let at = first; at < limit && found.length < count; at += MINUTE) {
    if ((wall(at, clock) / MINUTE - offset) % every === 0) {
      found.push(new Date(at).toISOString());
    }
  }
  return found;
}

/** Instants strictly after now. Dependency checks are not scheduled starts. */
export function possibleStarts(timing: CalendarTiming, now: Date, count: number): string[] {
  const { value } = timing;
  if (value.after) {
    return [];
  }
  const { rules, preset } = scheduledWindows(timing);
  const [base] = rules;
  if (preset && base?.everyMinutes !== undefined) {
    return intervalStarts(timing, now, count, base.start, base.everyMinutes);
  }
  if (rules.every((rule) => rule.enabled === false)) {
    return [];
  }
  return windowStarts(bounds(timing, now), count, rules, preset);
}

function windowStarts(
  { clock, from, shift, first, excluded }: ReturnType<typeof bounds>,
  count: number,
  rules: readonly CalendarWindow[],
  preset: boolean,
) {
  const starts = dayTimes(rules);
  const found: string[] = [];
  // Even a rule for the 31st recurs within 62 days.
  const limit = first + 63 * (count + excluded.size + 1);
  for (let n = first; n < limit; n++) {
    const date = new Date(n * DAY * MINUTE);
    for (const minuteOfDay of starts(date.getUTCDate(), ((date.getUTCDay() + 6) % 7) + 1)) {
      const local = date.getTime() + shift + minuteOfDay * MINUTE;
      if (excluded.has(new Date(local).toISOString().slice(0, 10))) {
        continue;
      }
      const instant = startAt(local, clock, preset);
      if (instant === undefined || instant < from) {
        continue;
      }
      found.push(new Date(instant).toISOString());
      if (found.length === count) {
        return found;
      }
    }
  }
  return found;
}
