// The run timeline's shape, worked out apart from how it is drawn: the window of time, a lane for
// each job with its runs as bars as long as they took, and the axis's ticks
// (concept/interface.md#data-health-page).
import { loadTitle, type OneLoad, type RunHistory, type RunStage } from "@dipper/core/browser";
import { hourIn } from "../../data/clock.ts";

export type PastRun = RunHistory["runs"][number];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The timeline looks back 24 hours until the person picks another range. */
const A_DAY = { key: "24h", word: "24 hours", hours: 24, tickHours: 3 } as const;

/** How far back the timeline looks. */
export const RANGES = [
  { key: "1h", word: "1 hour", hours: 1, tickHours: 10 / 60 },
  { key: "3h", word: "3 hours", hours: 3, tickHours: 0.5 },
  { key: "6h", word: "6 hours", hours: 6, tickHours: 1 },
  A_DAY,
  { key: "7d", word: "7 days", hours: 168, tickHours: 24 },
] as const;
export type Range = (typeof RANGES)[number];

/** The range with this key. 24 hours when the key names none. */
export const rangeOf = (key: string): Range => RANGES.find((each) => each.key === key) ?? A_DAY;

/** The stretch of time drawn, in epoch milliseconds, with the present inside it. */
export interface Window {
  readonly from: number;
  readonly to: number;
  readonly now: number;
}

/** The range back from now, and a twelfth of it ahead, for the runs schedules start next. */
export function windowOf(range: Range, now: number): Window {
  const span = range.hours * HOUR;
  return { from: now - span, to: now + span / 12, now };
}

/** Where an instant falls across the window, from 0 to 100, held inside it. */
export const placeOf = (at: number, { from, to }: Window): number =>
  Math.min(100, Math.max(0, ((at - from) / (to - from)) * 100));

/** One stretch of one run: the run waiting its turn, or running and how that went. */
export interface Bar {
  readonly key: string;
  readonly kind: "waiting" | Exclude<PastRun["status"], "queued">;
  /** Set while the run's models build on what it loaded. */
  readonly building?: true;
  readonly from: number;
  readonly to: number;
  readonly run: PastRun;
}

/** A wait shorter than this isn't drawn: every run waits a moment. */
const WAIT_WORTH_SHOWING = MINUTE;

export const ms = (iso: string | undefined): number | undefined =>
  iso === undefined ? undefined : Date.parse(iso);

interface Stretch {
  readonly stage: RunStage["stage"];
  readonly from: number;
  readonly to: number;
}

/** Adds a stretch, or lengthens the last one when it is the same stage or a brief wait. */
function extend(found: Stretch[], next: Stretch, brief: boolean): void {
  const last = found.at(-1);
  if (last !== undefined && (brief || last.stage === next.stage)) {
    found[found.length - 1] = { ...last, to: next.to };
  } else {
    found.push(next);
  }
}

/** What a started run did, without waits that ended within a minute. */
function stretchesOf({ stages = [] }: PastRun, started: number, end: number): readonly Stretch[] {
  const found: Stretch[] = [];
  for (const [at, { stage, at: began }] of stages.entries()) {
    const from = at === 0 ? started : Date.parse(began);
    const next = stages[at + 1];
    const to = next === undefined ? end : Date.parse(next.at);
    const brief = stage === "waiting" && next !== undefined && to - from < WAIT_WORTH_SHOWING;
    extend(found, { stage: brief ? next.stage : stage, from, to }, brief);
  }
  return found;
}

/** The run's bars: its wait in the queue where that was long or isn't over, then the run itself. */
function barsOf(run: PastRun, now: number): readonly Bar[] {
  const queued = Date.parse(run.queuedAt);
  const started = ms(run.startedAt);
  const ended = ms(run.endedAt);
  const waitEnd = started ?? ended ?? now;
  const waited =
    run.status === "queued" || waitEnd - queued >= WAIT_WORTH_SHOWING
      ? [{ key: `${run.id} wait`, kind: "waiting" as const, from: queued, to: waitEnd, run }]
      : [];
  if (run.status === "queued" || started === undefined) {
    return waited;
  }
  const { id, status: kind } = run;
  const end = ended ?? now;
  const stretches = stretchesOf(run, started, end);
  if (stretches.length === 0) {
    return [...waited, { key: id, kind, from: started, to: end, run }];
  }
  return [
    ...waited,
    ...stretches.map(({ stage, from, to }, at): Bar => ({
      key: at === 0 ? id : `${id} ${String(at)}`,
      // A run that failed while it waited still shows that it failed.
      kind: stage === "waiting" && !(kind === "failed" && to === end) ? "waiting" : kind,
      ...(stage === "building" ? { building: true } : {}),
      from,
      to,
      run,
    })),
  ];
}

/** One job's row of the timeline. */
export interface Lane {
  readonly job: string;
  readonly title: string;
  readonly bars: readonly Bar[];
  /** When a schedule next starts it, where one is on and that falls inside the window. */
  readonly next?: number;
}

/** The loads' lanes first, in their order, then every other job that ran, newest first. */
export function lanesOf(
  runs: readonly PastRun[],
  loads: readonly OneLoad[],
  window: Window,
): readonly Lane[] {
  const shown = runs.filter((run) => Date.parse(run.queuedAt) <= window.to);
  const jobs = [...new Set([...loads.map(({ name }) => name), ...shown.map(({ job }) => job)])];
  return jobs.flatMap((job) => {
    const load = loads.find(({ name }) => name === job);
    const bars = shown
      .filter((run) => run.job === job)
      .flatMap((run) => barsOf(run, window.now))
      .filter((bar) => bar.to >= window.from);
    const next = ms(load?.nextRunAt);
    const within = next !== undefined && next <= window.to;
    if (bars.length === 0 && !within) {
      return [];
    }
    return [{ job, title: load?.title ?? loadTitle(job), bars, ...(within ? { next } : {}) }];
  });
}

/** A tick on the axis. */
export interface Tick {
  readonly at: number;
  readonly label: string;
}

/** A tick's label: the day over a week, else a time such as "4 PM" or "4:10". */
function tickLabels(range: Range, timezone: string): (at: number) => string {
  if (range.tickHours === 24) {
    const day = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      timeZone: timezone,
    });
    return (at) => day.format(at);
  }
  const hour = new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZone: timezone });
  const minute = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });
  return (at) => {
    const parts = minute.formatToParts(at);
    const of = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return of("minute") === "00" ? hour.format(at) : `${of("hour")}:${of("minute")}`;
  };
}

/**
 * The ticks of a window: every ten minutes or half hour in a short window, then whole hours
 * of the client's day, every few hours, or each midnight.
 */
export function ticksOf(window: Window, range: Range, timezone: string): readonly Tick[] {
  const label = tickLabels(range, timezone);
  const step = Math.min(1, range.tickHours) * HOUR;
  const ticks: Tick[] = [];
  for (let at = Math.ceil(window.from / step) * step; at <= window.to; at += step) {
    if (range.tickHours < 1 || hourIn(timezone, new Date(at)) % range.tickHours === 0) {
      ticks.push({ at, label: label(at) });
    }
  }
  return ticks;
}

/** A length of time as "40 sec", "2 min 10 sec", or "1 hr 5 min". */
export function durationInWords(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  const [hours, minutes, rest] = [
    Math.floor(seconds / 3600),
    Math.floor((seconds % 3600) / 60),
    seconds % 60,
  ];
  if (hours > 0) {
    return minutes === 0 ? `${String(hours)} hr` : `${String(hours)} hr ${String(minutes)} min`;
  }
  if (minutes > 0) {
    return rest === 0 || minutes >= 10
      ? `${String(minutes)} min`
      : `${String(minutes)} min ${String(rest)} sec`;
  }
  return `${String(rest)} sec`;
}
