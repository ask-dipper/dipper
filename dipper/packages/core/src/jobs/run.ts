// Starts a job, runs it, and stops it (concept/work.md). Nothing is held while a job waits, so a
// wait of a week costs one row.
import { randomUUID } from "node:crypto";
import { setTimeout as pauseFor } from "node:timers/promises";
import { Value } from "typebox/value";
import type { Static, TSchema } from "typebox";
import {
  isOver,
  jobId,
  lineOf,
  newJob,
  over,
  queued,
  type Caller,
  type Job,
  type JobKind,
} from "./schema.ts";
import type { JobStore, Save } from "./store.ts";

const TRIES = 5;
const CUT_OFF = "Dipper stopped partway.";
const IN_DOUBT = "The change may or may not have happened. Check before trying again.";

/** Places for slow jobs, apart from the lanes quick ones run in. */
export interface Places {
  /** Takes a place and gives how to leave it, or undefined while all are taken. */
  readonly take: () => (() => void) | undefined;
}

/**
 * Something that trying again would not help. Its words are for whoever asked, so they hold
 * nobody's data.
 */
export class Refused extends Error {}

/** What a job is given besides its input. */
export interface JobCall {
  readonly id: string;
  readonly person: string;
  readonly now: Date;
  /** What it kept when it last let go, or null. */
  readonly progress: unknown;
  /** Fires when this server stops. */
  readonly stopping: AbortSignal;
  /**
   * Notes that a change outside may follow, and must resolve before it is sent. It throws once
   * another process has the job or someone stopped it.
   */
  readonly change: () => Promise<void>;
  /** Goes on in another place, leaving its own. False, changing nothing, while that has none. */
  readonly moveTo: (places: Places) => boolean;
}

/** Let go of until later, which also says that nothing outside is under way. */
export interface Again {
  readonly again: Date;
  /** Left out, it stays as it was. */
  readonly progress?: unknown;
  readonly slow?: boolean;
}

export type JobAnswer =
  | {
      readonly result: unknown;
      /** Short words for how it went, for the log. They hold nobody's data. */
      readonly outcome?: string;
    }
  | Again;

/** One kind of job, and what does it. */
export interface JobWork {
  readonly kind: JobKind;
  readonly run: (input: unknown, call: JobCall) => Promise<JobAnswer>;
  /**
   * Tells whoever should hear that a change was cut off, and gives the job's result. It may be
   * called again if it is cut off too. Without it, the job has no result.
   */
  readonly cutOff?: (input: unknown, call: JobCall, why: string) => Promise<unknown>;
}

export interface Jobs {
  readonly store: JobStore;
  /** What this process can do. It takes no other job. */
  readonly works: ReadonlyMap<string, JobWork>;
  /** Where slow jobs run. Without it, this process takes none. */
  readonly places?: Places | undefined;
  /** Whether this person is still here. */
  readonly listed: (person: string) => Promise<boolean>;
  readonly now: () => Date;
  /** How long a process may be silent before its jobs are taken from it. */
  readonly leaseMs: number;
}

/** A job's input, which its row keeps unchecked. */
export function inputOf<S extends TSchema>(schema: S, input: unknown): Static<S> {
  if (!Value.Check(schema, input)) {
    throw new Refused("Dipper can't read what this was asked to do.");
  }
  return input;
}

const at = (k: Jobs, ms = 0): string => new Date(k.now().getTime() + ms).toISOString();

export interface Want {
  readonly kind: JobKind;
  readonly input: unknown;
  /** The same key twice starts one job. */
  readonly key?: string;
  readonly origin?: string;
  readonly slow?: boolean;
  /** What lets it change something, for the log, such as its owner having set it up. */
  readonly because?: string | undefined;
}

/** Queues a job, and gives its id. Nothing runs yet. */
export async function start(k: Jobs, by: Caller, want: Want): Promise<string> {
  const { kind, input, key = randomUUID(), origin, slow, because = null } = want;
  const { person } = by;
  const job = newJob({ id: jobId(key), kind, input, person, origin, slow }, at(k));
  if (!(await k.store.add(job, lineOf(job, "started", job.created, { by, because })))) {
    const there = await k.store.read(job.id);
    if (there?.kind !== kind || there.person !== person) {
      throw new Refused("Other work already has that key.");
    }
  }
  return job.id;
}

/** Saves a change to a job this attempt still holds. Once it doesn't, what it found is dropped. */
const held = async (k: Jobs, { id, holder }: Job, work: (now: Job) => Save): Promise<boolean> =>
  k.store.change(id, (job) => (job.holder === holder ? work(job) : undefined));

/** A job this process has taken, and its place if it is a slow one. */
interface Taken {
  readonly job: Job;
  leave: (() => void) | undefined;
}

/** The stores a worker of this process looks after, which then does the slow jobs in them. */
export const attended = new WeakSet<JobStore>();

interface Which {
  readonly only?: string;
  /** Whether a quick job may be taken, and a slow one. */
  readonly quick?: boolean;
  readonly slow?: boolean;
}

/** A place for a slow job, if one may be taken. A worker looks after its own store's. */
const placeFor = (k: Jobs, slow = !attended.has(k.store)): Taken["leave"] =>
  slow ? k.places?.take() : undefined;

/** Takes this job if it is due, or the one that has been due longest, of those this process can do. */
export async function claim(k: Jobs, which: Which = {}): Promise<Taken | undefined> {
  const { only, quick = true, slow } = which;
  const leave = placeFor(k, slow);
  let taken: Taken | undefined;
  try {
    const job = await k.store.claim({
      ...{ kinds: [...k.works.keys()], only, quick, slow: leave !== undefined },
      ...{ now: at(k), holder: randomUUID(), lease: at(k, k.leaseMs) },
    });
    taken = job && { job, leave: job.slow ? leave : undefined };
    return taken;
  } finally {
    if (taken?.leave === undefined) {
      leave?.();
    }
  }
}

/** Ends a job whose change may or may not have happened, once whoever should hear of it has. */
async function leaveUnknown(k: Jobs, job: Job, call: JobCall, words: string): Promise<void> {
  const error = `${words} ${IN_DOUBT}`;
  let result: unknown = null;
  // When even telling them keeps being cut off, it ends all the same.
  if (job.attempts < TRIES) {
    try {
      result = (await k.works.get(job.kind)?.cutOff?.(job.input, call, error)) ?? null;
    } catch (problem) {
      if (!(problem instanceof Refused)) {
        throw problem;
      }
    }
  }
  const now = at(k);
  await held(k, job, (row) => ({
    put: over(row, "unknown", now, { result, error }),
    line: lineOf(row, "unknown", now, { error }),
  }));
}

/** Saves how an attempt that got to its end went. */
async function settle(k: Jobs, job: Job, answer: JobAnswer): Promise<void> {
  const now = at(k);
  await held(k, job, (row) => {
    if ("again" in answer) {
      const { again, progress = row.progress, slow = row.slow } = answer;
      const due = again.toISOString();
      return { put: queued(row, { due, progress, slow, attempts: 0, error: null }) };
    }
    const { result, outcome = null } = answer;
    return { put: over(row, "done", now, { result }), line: lineOf(row, "done", now, { outcome }) };
  });
}

/** Saves an attempt that went wrong having changed nothing. It gets a few more, a little later each. */
async function failed(k: Jobs, job: Job, error: unknown): Promise<void> {
  const words = error instanceof Error ? error.message : String(error);
  const refused = error instanceof Refused;
  const now = at(k);
  await held(k, job, (row) => {
    if (refused || row.attempts + 1 >= TRIES) {
      const outcome = refused ? words : null;
      return {
        put: over(row, "failed", now, { error: words }),
        line: lineOf(row, "failed", now, { error: words, outcome }),
      };
    }
    const due = at(k, 1000 * 2 ** row.attempts);
    return {
      put: queued(row, { due, error: words, attempts: row.attempts + 1 }),
      line: lineOf(row, "retried", now, { error: words }),
    };
  });
}

/** Saves that a change may follow. Nothing may be sent unless this attempt still has the job. */
async function beginChange(k: Jobs, job: Job): Promise<void> {
  const saved = await held(k, job, (row) => ({
    put: { ...row, changing: true },
    line: lineOf(row, "began", at(k)),
  }));
  if (!saved) {
    throw new Refused("It was stopped, or taken over, before it changed anything.");
  }
}

/** Runs the job with the access its person has now. */
async function attempt(k: Jobs, job: Job, call: JobCall): Promise<void> {
  const work = k.works.get(job.kind);
  if (work === undefined) {
    throw new Refused(`Dipper no longer does ${job.kind}.`);
  }
  if (job.attempts >= TRIES) {
    throw new Refused(CUT_OFF);
  }
  if (!(await k.listed(job.person))) {
    throw new Refused(`${job.person} no longer has access to this Dipper, so it didn't run.`);
  }
  await settle(k, job, await work.run(job.input, call));
}

const NEVER = new AbortController().signal;

/** Runs a job this process has taken, keeping the claim while it does. */
export async function perform(k: Jobs, taken: Taken, stopping = NEVER): Promise<void> {
  const { job } = taken;
  let { changing } = job;
  const beat = setInterval(() => {
    k.store.renew(job.id, job.holder ?? "", at(k, k.leaseMs)).catch(() => undefined); // The lease then runs out, as it should.
  }, k.leaseMs / 3).unref();
  const call: JobCall = {
    ...{ id: job.id, person: job.person, now: k.now(), progress: job.progress, stopping },
    change: async () => {
      await beginChange(k, job);
      changing = true;
    },
    moveTo: (places) => {
      const leave = places.take();
      if (leave !== undefined) {
        taken.leave?.();
        taken.leave = leave;
      }
      return leave !== undefined;
    },
  };
  try {
    // Whoever had it went quiet with a change under way.
    await (changing ? leaveUnknown(k, job, call, CUT_OFF) : attempt(k, job, call));
  } catch (error) {
    if (job.changing) {
      throw error;
    }
    await (changing
      ? leaveUnknown(k, job, call, error instanceof Error ? error.message : String(error))
      : failed(k, job, error));
  } finally {
    clearInterval(beat);
    taken.leave?.();
  }
}

/** Runs everything that is due now, one job at a time. Resolves with how many that was. */
export async function drain(k: Jobs): Promise<number> {
  let count = 0;
  for (let taken = await claim(k); taken !== undefined; taken = await claim(k)) {
    await perform(k, taken);
    count += 1;
  }
  return count;
}

/** How long a caller waits for another process that has the job. */
const WAIT_MS = 30_000;

/** Runs one job as far as it goes now, here or in whichever process has it, and gives it back. */
export async function advance(k: Jobs, id: string): Promise<Job | undefined> {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const mine = await claim(k, { only: id });
    if (mine !== undefined) {
      await perform(k, mine);
      continue;
    }
    const job = await k.store.read(id);
    if (job === undefined || !goesOn(k, job) || Date.now() > until) {
      return job;
    }
    await pauseFor(50);
  }
}

/** Whether it runs, is next, or is about to be tried again, and isn't for another process to do. */
function goesOn(k: Jobs, { kind, status, due, error }: Job): boolean {
  const next = status === "queued" && (error !== null || (due ?? "") <= at(k));
  return k.works.has(kind) && (status === "running" || next);
}

/** Has a job look again now, because what it waits for has moved on. False while it runs. */
export const wake = async (store: JobStore, id: string, now: string): Promise<boolean> =>
  store.change(id, (job) => (job.status === "queued" ? { put: { ...job, due: now } } : undefined));

/** Stops a job. One whose change is under way may still land it, so its outcome is unknown. */
export async function cancel(k: Jobs, by: Caller, id: string, because?: string): Promise<void> {
  const now = at(k);
  await k.store.change(id, (job) => {
    if (isOver(job)) {
      return undefined;
    }
    const error = job.changing ? "It was stopped partway, so check what it did." : null;
    return {
      put: over(job, job.changing ? "unknown" : "cancelled", now, { error }),
      line: lineOf(job, job.changing ? "unknown" : "stopped", now, {
        ...{ by, error, because: because ?? null },
      }),
    };
  });
}

/** Stops what came from something its owner deleted, and clears its words and data. */
export async function forgetFrom(k: Jobs, by: Caller, origin: string): Promise<void> {
  for (const { id } of await k.store.open(origin)) {
    await cancel(k, by, id, "What it came from was deleted.");
  }
  await k.store.clear(origin);
}
