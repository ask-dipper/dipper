// The run timeline's shape, worked out apart from how it is drawn: a lane for each job
// with its runs as bars as long as they took (concept/interface.md#data-health-page).
import { loadTitle, type OneLoad, type RunHistory } from "@dipper/core/browser";
import type { Window } from "../../data/time-axis.ts";

export type PastRun = RunHistory["runs"][number];

const MINUTE = 60_000;

/** One stretch of one run: the run waiting its turn, or running and how that went. */
export interface Bar {
  readonly key: string;
  readonly kind: "waiting" | Exclude<PastRun["status"], "queued">;
  readonly from: number;
  readonly to: number;
  readonly run: PastRun;
}

/** A wait shorter than this isn't drawn: every run waits a moment. */
const WAIT_WORTH_SHOWING = MINUTE;

export const ms = (iso: string | undefined): number | undefined =>
  iso === undefined ? undefined : Date.parse(iso);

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
  return [...waited, { key: run.id, kind: run.status, from: started, to: ended ?? now, run }];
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
