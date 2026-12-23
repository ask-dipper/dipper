import { Worker } from "node:worker_threads";
import { CommandError } from "../../errors.ts";
import { untilAborted } from "../../in-turn.ts";

const NOT_STARTED = "Couldn’t start the spreadsheet calculator. Try again.";
const NOT_CALCULATED =
  "Couldn’t calculate this workbook. Check the formulas or simplify the calculation.";

interface Limits {
  /** The longest a worker takes to load its code. */
  readonly startMs: number;
  /** The longest a job runs, counted from when a loaded worker gets it. */
  readonly runMs: number;
  /** How long a loaded worker is kept after the last job. */
  readonly idleMs: number;
}

const LIMITS: Limits = { startMs: 15_000, runMs: 15_000, idleMs: 5 * 60_000 };

/**
 * How long a job runs before the next worker starts to load beside it. Loading takes a second of
 * CPU, so a short job ends sooner without it, and the job after a long one needn't wait for it.
 */
const SPARE_AFTER_MS = 500;

export interface Job<T> {
  readonly data: unknown;
  readonly parse: (raw: unknown) => T;
  /** Stops the job, and its worker, once nobody waits for it. */
  readonly signal: AbortSignal | undefined;
}

interface Started {
  readonly child: Worker;
  /** Settles once the worker has loaded its code, or couldn't. */
  readonly loaded: Promise<unknown>;
}

/** The worker's next message, or `problem` when it takes too long, crashes or exits first. */
async function reply(child: Worker, ms: number, problem: string): Promise<unknown> {
  const done = Promise.withResolvers<unknown>();
  const fail = (cause: unknown) => {
    done.reject(new CommandError("upstream", problem, { cause }));
  };
  const onExit = () => {
    fail(new Error("The worker exited."));
  };
  // The worker of a running job keeps the process alive. An idle one's timer must not.
  const timeout = setTimeout(() => {
    fail(new Error(`No reply in ${String(ms)} ms.`));
  }, ms).unref();
  child.once("message", done.resolve);
  child.once("error", fail);
  child.once("exit", onExit);
  try {
    return await done.promise;
  } finally {
    clearTimeout(timeout);
    child.off("message", done.resolve);
    child.off("error", fail);
    child.off("exit", onExit);
  }
}

function start(url: URL, startMs: number): Started {
  const child = new Worker(url, {
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32 },
  });
  // `reply` reports a crash to whoever waits. An idle worker's has nobody to hear it, and without
  // a listener it would stop the whole server.
  child.on("error", () => undefined);
  return { child, loaded: reply(child, startMs, NOT_STARTED) };
}

/** The spare once it has loaded, or nothing when it couldn't, and the job starts its own worker. */
async function onceLoaded(
  worker: Started,
  signal: AbortSignal | undefined,
): Promise<Started | undefined> {
  worker.child.ref();
  try {
    await untilAborted(worker.loaded, signal);
    return worker;
  } catch (error) {
    await worker.child.terminate();
    if (signal?.aborted === true) {
      throw error;
    }
    return undefined;
  }
}

/** Runs one job in the worker, then stops it, so nothing of one workbook reaches the next. */
async function serve<T>(
  { child, loaded }: Started,
  { data, parse, signal }: Job<T>,
  runMs: number,
  onSent?: () => void,
): Promise<T> {
  try {
    await untilAborted(loaded, signal);
    child.postMessage(data);
    onSent?.();
    return parse(await untilAborted(reply(child, runMs, NOT_CALCULATED), signal));
  } finally {
    await child.terminate();
  }
}

// Parsing a reference runs under the same resource limits as evaluating a formula.
export async function workbookWorker<T>(url: URL, job: Job<T>): Promise<T> {
  return serve(start(url, LIMITS.startMs), job, LIMITS.runMs);
}

/**
 * Runs each job in a worker of its own, and keeps one more loaded for the next job, since loading
 * takes most of the time. None is kept before the first job, or long after the last.
 */
export function readyWorkers(
  url: URL,
  { startMs, runMs, idleMs }: Limits = LIMITS,
): { readonly run: <T>(job: Job<T>) => Promise<T> } {
  let spare: Started | undefined;
  let idle: NodeJS.Timeout | undefined;

  function drop(worker: Started | undefined): void {
    if (worker !== undefined && worker === spare) {
      spare = undefined;
      void worker.child.terminate();
    }
  }

  function keepSpare(): void {
    clearTimeout(idle);
    idle = setTimeout(() => {
      drop(spare);
    }, idleMs).unref();
    if (spare !== undefined) {
      return;
    }
    const next = start(url, startMs);
    spare = next;
    // After its listeners are on, as adding one makes the process wait for the worker again.
    next.child.unref();
    const dropNext = () => {
      drop(next);
    };
    next.child.once("exit", dropNext);
    void next.loaded.catch(dropNext);
  }

  return {
    run: async (job) => {
      const taken = spare;
      spare = undefined;
      const ready = taken === undefined ? undefined : await onceLoaded(taken, job.signal);
      const worker = ready ?? start(url, startMs);
      let long: NodeJS.Timeout | undefined;
      try {
        return await serve(worker, job, runMs, () => {
          long = setTimeout(keepSpare, SPARE_AFTER_MS);
        });
      } finally {
        clearTimeout(long);
        keepSpare();
      }
    },
  };
}
