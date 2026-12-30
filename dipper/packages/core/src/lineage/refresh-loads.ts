// What a refresh rule needs to know of a load: whether its regular refresh runs, how often, on
// which dates, and why a rule can't follow it. Only the regular refresh meets a rule, never an
// audit, a history load, or a run a person starts by itself.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { hasCustomTiming, type CalendarTiming } from "../loads/calendar.ts";
import { possibleStarts } from "../loads/calendar-times.ts";
import { calendarWords } from "../loads/calendar-words.ts";
import { clockOf } from "../loads/preset.ts";
import { isAudit, startsLoad, type Load, type LoadSchedule } from "../loads/runner.ts";
import { nextRun, readableCron } from "../schedule/cron.ts";
import { DAY_MS, formatter, MINUTE_MS, wall } from "../schedule/local-time.ts";
import type { Pace } from "./refresh-pace.ts";
import type { RefreshLoad } from "./refresh-schema.ts";

const DAY = DAY_MS / MINUTE_MS;
/** Far enough for two monthly starts, or a week of a start every five minutes. */
const AHEAD_MS = 63 * DAY_MS;
const MOST_STARTS = 2100;

/** The load's regular refresh, as a rule sees it. */
export interface Regular {
  readonly load: Load;
  readonly schedule: LoadSchedule | undefined;
  readonly on: boolean;
  /** Its next starts, or none where its times can't be worked out. */
  readonly starts: readonly string[];
  readonly pace: Pace;
  /** Whether it starts at most once on any date. Undefined where that can't be told. */
  readonly daily: boolean | undefined;
}

/** A clock change moves a daily start by an hour, which is no change in how often it runs. */
function longestGap(starts: readonly string[], timeZone: string): Pace {
  const clock = formatter(timeZone);
  const times = starts.map((at) => Date.parse(at));
  const gaps = times.slice(1).map((at, index) => {
    const last = times[index] ?? at;
    const gap = at - last;
    return (gap < DAY_MS / 2 ? gap : wall(at, clock) - wall(last, clock)) / MINUTE_MS;
  });
  return gaps.length === 0 ? undefined : gaps.reduce((most, gap) => Math.max(most, gap));
}

/** The local date of an instant, as 2026-11-18. */
const dateIn = (at: string, timeZone: string): string =>
  new Date(wall(Date.parse(at), formatter(timeZone))).toISOString().slice(0, 10);

/** The times of a line Dipper Connectors didn't write, such as one in a client's own pipe. */
function cronStarts({ cron, zone }: CalendarTiming, now: Date): string[] {
  const readable = readableCron(cron);
  const starts: string[] = [];
  let next = readable && nextRun(readable, { timezone: zone }, now);
  while (
    readable &&
    next &&
    starts.length < MOST_STARTS &&
    next.getTime() < now.getTime() + AHEAD_MS
  ) {
    starts.push(next.toISOString());
    next = nextRun(readable, { timezone: zone }, next);
  }
  return starts;
}

function startsOf(schedule: LoadSchedule, now: Date): string[] {
  const clock = clockOf(schedule);
  const timing = { ...clock, cron: clock.cron.replace(/^\*\//u, "0-59/") };
  try {
    const found = possibleStarts(timing, now, MOST_STARTS);
    return found.filter((at) => Date.parse(at) < now.getTime() + AHEAD_MS);
  } catch (error) {
    if (error instanceof CommandError) {
      return cronStarts(timing, now);
    }
    throw error;
  }
}

export function regularOf(
  load: Load,
  { now, timezone }: Pick<Context, "now" | "timezone">,
): Regular {
  const { schedules } = load;
  const schedule =
    schedules.find(({ role }) => role === "refresh") ?? schedules.find((each) => !isAudit(each));
  if (schedule === undefined) {
    return { load, schedule, on: false, starts: [], pace: undefined, daily: undefined };
  }
  const on = startsLoad(schedule, schedules);
  if (clockOf(schedule).value.after !== undefined) {
    // It runs once a day, when the loads it follows are in.
    return { load, schedule, on, starts: [], pace: DAY, daily: true };
  }
  const starts = startsOf(schedule, now());
  const dates = new Set(starts.map((at) => dateIn(at, timezone)));
  return {
    load,
    schedule,
    on,
    starts,
    pace: on
      ? longestGap(starts, schedule.calendar?.value.zone ?? clockOf(schedule).zone)
      : undefined,
    daily: starts.length === 0 ? undefined : dates.size === starts.length,
  };
}

export function scheduleWords({ schedule }: Regular, now: Date): string {
  if (schedule === undefined) {
    return "By hand";
  }
  return hasCustomTiming(schedule.calendar?.value, now.getTime())
    ? calendarWords(clockOf(schedule), now)
    : schedule.when;
}

/** Why a rule can't follow the load by itself. */
export function loadProblem({ load, schedule, on }: Regular): string | undefined {
  if (schedule === undefined) {
    return `${load.name} has no schedule, so nothing refreshes it on its own. Give it one first.`;
  }
  return on
    ? undefined
    : `${load.name}'s regular refresh is off, so it would never make the model due. Turn it on first.`;
}

export function refreshLoadOf(regular: Regular, now: Date): RefreshLoad {
  const { load, schedule, on } = regular;
  const problem = loadProblem(regular);
  const nextRunAt = on ? (schedule?.nextRunAt ?? regular.starts[0]) : undefined;
  return {
    load: load.name,
    title: load.title,
    when: scheduleWords(regular, now),
    ...(schedule?.timeZone === undefined ? {} : { timeZone: schedule.timeZone }),
    on,
    ...(nextRunAt === undefined ? {} : { nextRunAt }),
    ...(problem === undefined ? {} : { problem }),
  };
}

/** When a rule is next met, and how long it can go between times. */
export interface Due {
  readonly next: readonly string[];
  readonly pace: Pace;
}

/** The dates every load starts on, each with its last load's start. */
function sharedStarts(loads: readonly Regular[], timezone: string): string[] {
  const [first, ...rest] = loads.map(
    ({ starts }) => new Map(starts.map((at) => [dateIn(at, timezone), at])),
  );
  return [...(first ?? [])].flatMap(([date, at]) => {
    const others = rest.map((dates) => dates.get(date));
    const all = others.filter((other) => other !== undefined);
    return all.length < others.length ? [] : [[at, ...all].toSorted().at(-1) ?? at];
  });
}

export function dueAfter(loads: readonly Regular[], timezone: string): Due {
  const [only] = loads;
  if (loads.length === 1 && only !== undefined) {
    return { next: only.starts.slice(0, 3), pace: only.pace };
  }
  if (loads.some(({ starts }) => starts.length === 0)) {
    // One that follows other loads has no times, but runs once a day all the same.
    const known = loads.every(({ daily }) => daily === true);
    return { next: [], pace: known ? DAY : undefined };
  }
  const shared = sharedStarts(loads, timezone);
  // Where one load runs later on some days, dates still come a day apart.
  const days = shared.map((at) => `${dateIn(at, timezone)}T00:00:00.000Z`);
  return { next: shared.slice(0, 3), pace: longestGap(days, "UTC") };
}

export function dueAt(
  at: string,
  weekdays: readonly number[] | undefined,
  { now, timezone }: Pick<Context, "now" | "timezone">,
): Due {
  const cron = `${String(Number(at.slice(3)))} ${String(Number(at.slice(0, 2)))} * * *`;
  // The regular clock, not a custom window, so a time the clocks skip falls right after.
  const starts = possibleStarts({ cron, zone: timezone, value: {} }, now(), 28);
  const wanted = starts.filter((start) => {
    const day = new Date(`${dateIn(start, timezone)}T00:00:00.000Z`).getUTCDay();
    return weekdays?.includes(day === 0 ? 7 : day) ?? true;
  });
  const days = wanted.map((start) => `${dateIn(start, timezone)}T00:00:00.000Z`);
  return { next: wanted.slice(0, 3), pace: longestGap(days, "UTC") };
}
