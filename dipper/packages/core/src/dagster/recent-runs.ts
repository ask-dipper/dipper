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

type ByRunner = ReadonlyMap<string, Static<typeof Run>[]>;

/** What the last list of a Dagster's loads found, to spare the next one the same lookups. */
export interface RunMemory {
  /** The newest run of all, when it was read. */
  newest?: string | undefined;
  /** The runs of each job and schedule whose newest runs had all ended, by keyOf. */
  ended: ByRunner;
}

const memories = new Map<string, RunMemory>();

/** The memory of the Dagster at `url`, which every request in this process shares. */
export function runMemoryOf(url: string): RunMemory {
  const memory = memories.get(url) ?? { ended: new Map() };
  memories.set(url, memory);
  return memory;
}

/** Keep just the fields used by recentOf. A long backfill can occupy the entire window. */
function byRunner(newest: readonly Static<typeof ListedRun>[]) {
  const known = new Map<string, Static<typeof Run>[]>();
  const add = (runner: Runner, run: Static<typeof Run>) => {
    const key = keyOf(runner);
    const runs = known.get(key);
    if (runs === undefined) {
      known.set(key, [run]);
    } else if (runs.length < RECENT) {
      runs.push(run);
    }
  };
  for (const { jobName: job, tags, runId, status, startTime = null, endTime = null } of newest) {
    const run = { runId, status, startTime, endTime };
    add({ job }, run);
    const schedule = tagValue(tags, SCHEDULE_TAG);
    if (schedule !== undefined) {
      add({ job, schedule }, run);
    }
  }
  return known;
}

const allEnded = (runs: readonly Static<typeof Run>[]): boolean =>
  runs.every(({ endTime }) => typeof endTime === "number");

interface Latest {
  readonly id: string | undefined;
  readonly known: ByRunner;
}

/**
 * If no run has started since the last list, every finished run still stands. Otherwise
 * read the full window. Only reuse older results when the window covers every new run.
 */
export async function newestRuns(
  ask: Ask,
  { newest, ended }: RunMemory,
  signal: AbortSignal | undefined,
): Promise<Latest> {
  const read = async (limit: number) =>
    windowRuns(
      ask,
      { filter: {}, limit },
      (typename) => `Dagster couldn't list its runs (${typename}).`,
      signal,
    );
  if (newest !== undefined && (await read(1))[0]?.runId === newest) {
    return { id: newest, known: ended };
  }
  const window = await read(NEWEST);
  const known = byRunner(window);
  const stands = window.some(({ runId }) => runId === newest);
  return { id: window[0]?.runId, known: stands ? new Map([...ended, ...known]) : known };
}

/** Look up only the jobs and schedules missing from the window or still in flight last time. */
export async function recentRuns(
  ask: Ask,
  runners: readonly Runner[],
  { newest, memory }: { newest: Latest; memory: RunMemory },
  signal: AbortSignal | undefined,
): Promise<(runner: Runner) => Static<typeof Run>[]> {
  const found = new Map<string, Static<typeof Run>[]>();
  const filters = new Map<string, unknown>();
  for (const runner of runners) {
    const key = keyOf(runner);
    const runs = newest.known.get(key);
    if (runs !== undefined) {
      found.set(key, runs);
    } else {
      const { job, schedule } = runner;
      filters.set(
        key,
        schedule === undefined ? { pipelineName: job } : taggedRuns(job, SCHEDULE_TAG, schedule),
      );
    }
  }
  for (const [key, runs] of await runsOfEach(ask, filters, RECENT, signal)) {
    found.set(key, runs);
  }
  memory.newest = newest.id;
  memory.ended = new Map([...found].filter(([, runs]) => allEnded(runs)));
  return (runner) => found.get(keyOf(runner)) ?? [];
}
