// The newest runs of every load and of each of its schedules, for the list of loads. Dagster looks
// runs up once for each job or schedule that is asked for them, which made the list slower with
// every load. So this reads the newest runs of all jobs at once, and looks up only the jobs and
// schedules that have none among them, such as a weekly audit.
import type { Static } from "typebox";
import type { Ask } from "./ask.ts";
import { taggedRuns, type ListedRun, type Run, type Runner } from "./job-runs.ts";
import { SCHEDULE_TAG } from "./queue.ts";
import { tagValue } from "./reply.ts";
import { runsOfEach, windowRuns } from "./run-lists.ts";

/** How many of the newest runs to read at once: a day or so of a busy stack's. */
const NEWEST = 500;

/** The newest runs of a job or a schedule: the last one, and enough to say how long they take. */
export const RECENT = 20;

const keyOf = ({ job, schedule }: Runner): string => JSON.stringify([job, schedule]);

/** The newest runs of every job, newest first. */
export const newestRuns = async (
  ask: Ask,
  signal: AbortSignal | undefined,
): Promise<Static<typeof ListedRun>[]> =>
  windowRuns(
    ask,
    { filter: {}, limit: NEWEST },
    (typename) => `Dagster couldn't list its runs (${typename}).`,
    signal,
  );

/** What the last list of a Dagster's loads found, to spare the next one the same lookups. */
export interface RunMemory {
  /** The newest run of all, when it was read. */
  newest?: string | undefined;
  /** The runs of each job and schedule whose newest runs had all ended, by keyOf. */
  ended: ReadonlyMap<string, Static<typeof Run>[]>;
}

const memories = new Map<string, RunMemory>();

/** The memory of the Dagster at `url`, which every request in this process shares. */
export function runMemoryOf(url: string): RunMemory {
  const memory = memories.get(url) ?? { ended: new Map() };
  memories.set(url, memory);
  return memory;
}

/** The runs in `newest` by the job, and by the schedule, that started each. */
function byRunner(newest: readonly Static<typeof ListedRun>[]) {
  const known = new Map<string, Static<typeof Run>[]>();
  for (const run of newest) {
    const schedule = tagValue(run.tags, SCHEDULE_TAG);
    const runners = [
      { job: run.jobName },
      ...(schedule === undefined ? [] : [{ job: run.jobName, schedule }]),
    ];
    for (const key of runners.map(keyOf)) {
      known.set(key, [...(known.get(key) ?? []), run]);
    }
  }
  return known;
}

const allEnded = (runs: readonly Static<typeof Run>[]): boolean =>
  runs.every(({ endTime }) => typeof endTime === "number");

/**
 * The newest runs of each of `runners`: from `newest` where it has any, and asked for otherwise.
 * When `newest` still holds the run that was newest last time, it holds every run since. So a job
 * with none in it has had none since, and what `memory` has of it still stands.
 */
export async function recentRuns(
  ask: Ask,
  runners: readonly Runner[],
  { newest, memory }: { newest: readonly Static<typeof ListedRun>[]; memory: RunMemory },
  signal: AbortSignal | undefined,
): Promise<(runner: Runner) => Static<typeof Run>[]> {
  const stands = newest.some(({ runId }) => runId === memory.newest);
  const known = new Map([...(stands ? memory.ended : []), ...byRunner(newest)]);
  const missing = runners.filter((runner) => !known.has(keyOf(runner)));
  const filters = new Map(
    missing.map((runner) => [
      keyOf(runner),
      runner.schedule === undefined
        ? { pipelineName: runner.job }
        : taggedRuns(runner.job, SCHEDULE_TAG, runner.schedule),
    ]),
  );
  const asked = await runsOfEach(ask, filters, RECENT, signal);
  const found = new Map(
    [...known, ...asked].map(([key, runs]) => [key, runs.slice(0, RECENT)] as const),
  );
  memory.newest = newest[0]?.runId;
  memory.ended = new Map([...found].filter(([, runs]) => allEnded(runs)));
  return (runner) => found.get(keyOf(runner)) ?? [];
}
