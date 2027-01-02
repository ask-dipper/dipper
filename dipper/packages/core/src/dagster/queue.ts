// Works out why a queued run waits, from what Dagster's API gives (concept/data-stack.md#runs).
// Dagster has no "place in line": it lists the runs in flight and its queue's limits, and its
// queue takes waiting runs by priority, then oldest first, each as soon as no limit holds it back.
// This file follows the same rules, so the runs it names ahead are the ones Dagster will run first.
import type { Static } from "typebox";
import type { ActiveRun, RunFacts, RunList } from "../loads/run-reader.ts";
import type { RunAhead, Waiting } from "../loads/run-waiting.ts";
import { instant, type ListedRun } from "./job-runs.ts";
import { tagValue } from "./reply.ts";

/** A run in flight as Dagster lists it. */
type FlightRun = Static<typeof ListedRun>;

/** One of the queue's limits on runs that carry a tag (Dagster's tag_concurrency_limits). */
export interface TagLimit {
  readonly key: string;
  /** A value the tag must have, or unset for any value. */
  readonly value?: string | undefined;
  /** True when each value of the tag is limited on its own. */
  readonly perValue: boolean;
  readonly limit: number;
}

/** The queue's limits. With no `atOnce`, only tags hold runs back. A limit of 0 lets no run start. */
export interface QueueLimits {
  readonly atOnce?: number | undefined;
  readonly tags: readonly TagLimit[];
}

/** What working out the queue takes. */
export interface Flight {
  readonly runs: readonly FlightRun[];
  readonly limits: QueueLimits;
  /** How long each job's last run that succeeded took, in seconds, by job name. */
  readonly usual: ReadonlyMap<string, number>;
  /** Now, in seconds since 1970. */
  readonly now: number;
}

export const BACKFILL_TAG = "dagster/backfill";
/** Says who started a run or a history load in Dipper. */
export const STARTED_BY_TAG = "dipper/started-by";

/** Names the schedule that started a run. */
export const SCHEDULE_TAG = "dagster/schedule_name";

const WAITING = new Set(["QUEUED", "NOT_STARTED", "MANAGED"]);
const TAGS = {
  priority: "dagster/priority",
  partition: "dagster/partition",
  backfill: BACKFILL_TAG,
  schedule: SCHEDULE_TAG,
  sensor: "dagster/sensor_name",
  startedBy: STARTED_BY_TAG,
  model: "dipper/dbt-draft",
  pipe: "dipper/pipe-draft",
};

function priorityOf(run: FlightRun): number {
  const priority = Number(tagValue(run.tags, TAGS.priority) ?? "0");
  return Number.isFinite(priority) ? priority : 0;
}

/**
 * What the run's tags say about it: who or what started it, its partition, the draft it checks. Also
 * whether this connection is refused canceling it.
 */
export function factsOf({
  tags,
  hasTerminatePermission,
}: Pick<FlightRun, "tags" | "hasTerminatePermission">): RunFacts {
  const tag = (key: string) => tagValue(tags, key);
  const said: [string | undefined, (value: string) => string][] = [
    [tag(TAGS.pipe), (pipe) => `check of pipe ${pipe}`],
    [tag(TAGS.model), (model) => `check of dbt draft ${model}`],
    [tag(TAGS.partition), (partition) => `partition ${partition}`],
    [tag(TAGS.backfill), () => "part of a backfill"],
    [tag(TAGS.schedule), (schedule) => `started by schedule ${schedule}`],
    [tag(TAGS.sensor), (sensor) => `started by sensor ${sensor}`],
  ];
  const parts = said.flatMap(([value, words]) => (value === undefined ? [] : [words(value)]));
  const facts = {
    about: parts.length === 0 ? undefined : parts.join(", "),
    startedBy: tag(TAGS.startedBy),
    partition: tag(TAGS.partition),
    schedule: tag(TAGS.schedule),
    sensor: tag(TAGS.sensor),
    backfill: tag(TAGS.backfill) === undefined ? undefined : true,
    cancelable: hasTerminatePermission ? undefined : (false as const),
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined));
}

/** The count a limit keeps for this run, by name, or undefined when the limit doesn't cover it. */
function bucketOf(run: FlightRun, limit: TagLimit): string | undefined {
  const value = tagValue(run.tags, limit.key);
  if (value === undefined || (limit.value !== undefined && limit.value !== value)) {
    return undefined;
  }
  return limit.perValue || limit.value !== undefined ? `${limit.key}=${value}` : limit.key;
}

/** What holds a waiting run back: every run, or the runs that share one tag's count. */
interface Hold {
  readonly bucket?: { readonly name: string; readonly limit: TagLimit };
  /** How many runs go at once under it. */
  readonly capacity: number;
}

/** The runs Dagster has let in so far, as it counts them. */
class Admitted {
  readonly runs: FlightRun[] = [];
  readonly #counts = new Map<string, number>();
  readonly #limits: QueueLimits;

  constructor(limits: QueueLimits) {
    this.#limits = limits;
  }

  add(run: FlightRun): void {
    this.runs.push(run);
    for (const limit of this.#limits.tags) {
      const bucket = bucketOf(run, limit);
      if (bucket !== undefined) {
        this.#counts.set(bucket, (this.#counts.get(bucket) ?? 0) + 1);
      }
    }
  }

  /** What holds the run back now, or undefined when Dagster would start it. */
  holding(run: FlightRun): Hold | undefined {
    for (const limit of this.#limits.tags) {
      const name = bucketOf(run, limit);
      if (name !== undefined && (this.#counts.get(name) ?? 0) >= limit.limit) {
        return { bucket: { name, limit }, capacity: limit.limit };
      }
    }
    const { atOnce } = this.#limits;
    return atOnce !== undefined && this.runs.length >= atOnce ? { capacity: atOnce } : undefined;
  }
}

const under = (run: FlightRun, hold: Hold): boolean =>
  hold.bucket === undefined || bucketOf(run, hold.bucket.limit) === hold.bucket.name;

// In words for people: no tool or tag names, which mean nothing to someone at a brand.
function whyOf(hold: Hold, behind: number): string {
  if (hold.capacity === 0) {
    return hold.bucket === undefined
      ? "No runs start here for now: the limit on runs at once is 0."
      : "Runs like this one don't start for now: their limit is 0.";
  }
  const ahead = behind === 1 ? "1 run is ahead of it" : `${String(behind)} runs are ahead of it`;
  if (hold.bucket === undefined) {
    const atOnce =
      hold.capacity === 1
        ? "Only one run goes at a time"
        : `Up to ${String(hold.capacity)} runs go at once`;
    return `${atOnce} here, and ${ahead}.`;
  }
  const atOnce = hold.capacity === 1 ? "one at a time" : `${String(hold.capacity)} at once`;
  return `Runs like this one go ${atOnce}, and ${ahead}.`;
}

/** A run in flight as run.list shows it, before why it waits. */
function listed(run: FlightRun, takes: number | undefined, running: boolean): ActiveRun {
  return {
    id: run.runId,
    job: run.jobName,
    status: running ? "running" : "queued",
    ...factsOf(run),
    queuedAt: instant(run.creationTime),
    ...(typeof run.startTime === "number" ? { startedAt: instant(run.startTime) } : {}),
    ...(takes === undefined ? {} : { usualSeconds: Math.round(takes) }),
  };
}

/** The queue as it stands: who is in, and for each waiting run, what holds it and who is ahead. */
export function queueOf({ runs, limits, usual, now }: Flight): RunList {
  const running = runs
    .filter((run) => !WAITING.has(run.status))
    .toSorted((a, b) => (a.startTime ?? a.creationTime) - (b.startTime ?? b.creationTime));
  const queued = runs
    .filter((run) => WAITING.has(run.status))
    .toSorted((a, b) => priorityOf(b) - priorityOf(a) || a.creationTime - b.creationTime);
  const admitted = new Admitted(limits);
  running.forEach((run) => {
    admitted.add(run);
  });
  const inFlight = new Set(running);
  const held: FlightRun[] = [];

  const ahead = (run: FlightRun): RunAhead => {
    const takes = usual.get(run.jobName);
    const elapsed = inFlight.has(run) ? now - (run.startTime ?? now) : 0;
    return {
      id: run.runId,
      job: run.jobName,
      status: inFlight.has(run) ? "running" : "queued",
      ...factsOf(run),
      ...(takes === undefined
        ? {}
        : { remainingSeconds: Math.max(0, Math.round(takes - elapsed)) }),
    };
  };

  const waitingOf = (run: FlightRun): Waiting | undefined => {
    const hold = admitted.holding(run);
    if (hold === undefined) {
      // Dagster starts it on its next pass, and it then counts against those behind it.
      admitted.add(run);
      return undefined;
    }
    const behind = [...admitted.runs, ...held].filter((each) => under(each, hold)).map(ahead);
    held.push(run);
    const known = hold.capacity > 0 && behind.every((each) => each.remainingSeconds !== undefined);
    const total = behind.reduce((sum, each) => sum + (each.remainingSeconds ?? 0), 0);
    return {
      place: held.length,
      why: whyOf(hold, behind.length),
      behind,
      ...(known ? { startsInSeconds: Math.ceil(total / hold.capacity) } : {}),
    };
  };

  const shown = (run: FlightRun, waiting?: Waiting): ActiveRun => ({
    ...listed(run, usual.get(run.jobName), inFlight.has(run)),
    ...(waiting === undefined ? {} : { waiting }),
  });

  return {
    runs: [...running.map((run) => shown(run)), ...queued.map((run) => shown(run, waitingOf(run)))],
    ...(limits.atOnce === undefined ? {} : { atOnce: limits.atOnce }),
  };
}
