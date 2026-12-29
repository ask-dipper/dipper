// Answers people's reads on worker threads (read-worker.ts), so they use more than one core and
// the main thread stays free for the chat, sign-in, and small requests. Only commands marked
// `thread` come here (packages/core/src/command.ts).
import { createGate, failure, onRepoWrite, type Envelope, type UsageLog } from "@dipper/core";
import type { FromReader, ReadJob } from "./read-protocol.ts";
import {
  ReadThreads,
  THREAD_LIMITS,
  threadClock,
  type ReadThread,
  type StartThread,
  type ThreadClock,
  type ThreadLimits,
} from "./read-threads.ts";
import { log, withRequestId, type ErrorFields } from "./telemetry/log.ts";

/** How a job ended. */
type Answer =
  | { readonly kind: "answered"; readonly ok: boolean; readonly body: Uint8Array }
  /** The main thread must run the command itself. */
  | { readonly kind: "needs-main" }
  /** The command threw. The worker keeps everything but what a log line may say. */
  | { readonly kind: "crashed"; readonly error: ErrorFields }
  /** No worker could finish it. */
  | { readonly kind: "failed"; readonly envelope: Envelope };

export interface ReadPool {
  /** Whether a worker can take a job now. Otherwise the main thread runs reads itself. */
  readonly ready: () => boolean;
  /**
   * Runs the job on the least busy worker, in the person's turn. Rejects with a CommandError when
   * too much waits already, or the caller stops waiting for a turn.
   */
  readonly run: (job: ReadJob, signal: AbortSignal) => Promise<Answer>;
  /** Starts the workers. Until one is ready, the main thread serves. */
  readonly start: () => void;
  /** Lets the workers go. Call it once no request is left, and before the stores close. */
  readonly close: () => Promise<void>;
}

interface ReadPoolOptions {
  readonly size: number;
  readonly thread: StartThread;
  /** Where the main thread records the calls its workers answered. */
  readonly usage: Pick<UsageLog, "record">;
  /** Told whenever the first worker is ready or the last one ended. */
  readonly serving?: (yes: boolean) => void;
  /** Tests pass their own. */
  readonly clock?: ThreadClock;
  readonly limits?: Partial<ThreadLimits>;
}

/**
 * How many jobs a worker has at a time. Most of them only wait for Cube, whose own turns limit the
 * rows a worker holds, so a few slow queries must not keep out a page that needs none.
 */
const JOBS_EACH = 100;
/** How many one person may have on all workers. A big app has about 30 tiles, and two may be open. */
const JOBS_PER_PERSON = 64;
/** How many more may wait. */
const WAITING = 256;
/** The longest a query waits for Cube (packages/core/src/cube/turns.ts). */
const WAIT_MS = 180_000;
/** Long enough for a new worker to start in place of one that ended. */
const REPLACED_MS = 10_000;

const FAILED: Answer = {
  kind: "failed",
  envelope: failure("upstream", "Dipper couldn’t finish this request. Try again."),
};

/** A job whose worker ended before it answered. */
const LOST = "lost";

type Ask = (answer: Answer | typeof LOST) => void;

/** The jobs on each thread, and what to call when one ends. */
class Jobs {
  private readonly usage: Pick<UsageLog, "record">;
  private readonly asked = new Map<ReadThread, Map<number, Ask>>();
  private lastId = 0;

  constructor(usage: Pick<UsageLog, "record">) {
    this.usage = usage;
  }

  count(thread: ReadThread): number {
    return this.asked.get(thread)?.size ?? 0;
  }

  /** Has the thread run the job. It answers a stopped job too, so the job counts until it ends. */
  async run(thread: ReadThread, job: ReadJob, signal: AbortSignal): Promise<Answer | typeof LOST> {
    this.lastId += 1;
    const id = this.lastId;
    const answer = Promise.withResolvers<Answer | typeof LOST>();
    const own = this.asked.get(thread) ?? new Map<number, Ask>();
    this.asked.set(thread, own.set(id, answer.resolve));
    const abort = () => {
      thread.send({ type: "abort", id });
    };
    thread.send({ type: "run", id, job });
    if (signal.aborted) {
      abort();
    }
    signal.addEventListener("abort", abort, { once: true });
    try {
      return await answer.promise;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  /** The thread ended, so none of its jobs will be answered. */
  lose(thread: ReadThread): void {
    const lost = this.asked.get(thread);
    this.asked.delete(thread);
    for (const ask of lost?.values() ?? []) {
      ask(LOST);
    }
  }

  hear(thread: ReadThread, message: FromReader): void {
    switch (message.type) {
      case "answered":
        this.record(message.usage);
        if (message.body instanceof Uint8Array) {
          const { ok, body } = message;
          this.finish(thread, message.id, { kind: "answered", ok, body });
        }
        break;
      case "needs-main":
        this.finish(thread, message.id, { kind: "needs-main" });
        break;
      case "crashed":
        this.record(message.usage);
        this.finish(thread, message.id, { kind: "crashed", error: message.error });
        break;
      case "log":
        logFor(message);
        break;
      case "ready":
      case "pong":
        break;
    }
  }

  private finish(thread: ReadThread, id: number, answer: Answer): void {
    const own = this.asked.get(thread);
    const ask = own?.get(id);
    own?.delete(id);
    ask?.(answer);
  }

  private record(events: Extract<FromReader, { type: "answered" }>["usage"]): void {
    for (const event of events) {
      this.usage.record(event);
    }
  }
}

/** Writes a worker's line, under the request it was working for. */
function logFor({ event, error, requestId }: Extract<FromReader, { type: "log" }>): void {
  const write = () => {
    log(event === "draft_unreadable" ? "warn" : "error", event, { error });
  };
  if (requestId === undefined) {
    write();
  } else {
    withRequestId(requestId, write);
  }
}

/** The thread with the fewest jobs, if any takes jobs. */
function leastBusy(threads: readonly ReadThread[], jobs: Jobs): ReadThread | undefined {
  let least: ReadThread | undefined;
  for (const thread of threads) {
    if (least === undefined || jobs.count(thread) < jobs.count(least)) {
      least = thread;
    }
  }
  return least;
}

export function createReadPool({
  size,
  thread: start,
  usage,
  serving = () => undefined,
  clock = threadClock,
  limits,
}: ReadPoolOptions): ReadPool {
  const jobs = new Jobs(usage);
  const threads = new ReadThreads({
    ...{ size, start, clock, serving },
    limits: { ...THREAD_LIMITS, ...limits },
    heard: (thread, message) => {
      jobs.hear(thread, message);
    },
    ended: (thread) => {
      jobs.lose(thread);
    },
  });

  // Before the write's reply is sent, so whoever wrote then reads what they wrote.
  onRepoWrite(() => {
    threads.tell({ type: "repo-changed" });
  });

  const turns = createGate({
    name: "read workers",
    slots: size * JOBS_EACH,
    perOwner: JOBS_PER_PERSON,
    waitingPerOwner: WAITING,
    waiting: WAITING,
    waitMs: WAIT_MS,
    after: clock.after,
  });

  /** Runs the job on a thread, once there is one, or says there won't be one soon. */
  async function onThread(job: ReadJob, signal: AbortSignal) {
    await threads.whenReady(REPLACED_MS);
    // Chosen and counted in one go, so two jobs at once don't both take the same free thread.
    const thread = leastBusy(threads.ready(), jobs);
    return thread === undefined ? undefined : jobs.run(thread, job, signal);
  }

  /**
   * Asks a second worker when the first ends before it answers. Never the main thread: a read that
   * used up a worker's memory would then take down the chat and sign-in with it.
   */
  async function answered(job: ReadJob, signal: AbortSignal): Promise<Answer> {
    const first = await onThread(job, signal);
    if (first !== LOST) {
      return first ?? { kind: "needs-main" };
    }
    const second = signal.aborted ? LOST : await onThread(job, signal);
    return second === undefined || second === LOST ? FAILED : second;
  }

  return {
    ready: () => threads.ready().length > 0,
    run: async (job, signal) => turns.run(job.email, signal, async () => answered(job, signal)),
    start: () => {
      threads.start();
    },
    close: async () => threads.close(),
  };
}
