// Keeps the read workers running for the pool (read-pool.ts): starts them one at a time, replaces
// one that ends, stops one that hangs, and gives up for a while when they keep ending.
import { Worker } from "node:worker_threads";
import { readWorkerEnv } from "@dipper/core";
import { Value } from "typebox/value";
import {
  FromReader,
  type FromReader as Message,
  type ReaderStart,
  type ToReader,
} from "./read-protocol.ts";
import { errorName, log } from "./telemetry/log.ts";

/**
 * Enough for the model, the files and the rows of a few reads. A worker that needs more ends. V8
 * ignores the first number when NODE_OPTIONS sets --max-old-space-size for the whole process.
 */
const HEAP = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 };

/** One worker thread, as the pool sees it. Tests pass their own. */
export interface ReadThread {
  readonly send: (message: ToReader) => void;
  /** Ends it at once, whatever it is doing. */
  readonly stop: () => void;
}

/** Hears what a thread sends, as it came, and that it ended. */
interface ThreadEars {
  readonly message: (raw: unknown) => void;
  readonly ended: () => void;
}

export type StartThread = (ears: ThreadEars) => ReadThread;

export interface ThreadClock {
  /** Milliseconds from some fixed point. */
  readonly now: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
  readonly every: (ms: number, tick: () => void) => () => void;
}

export const threadClock: ThreadClock = {
  now: () => performance.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => {
      clearTimeout(timer);
    };
  },
  every: (ms, tick) => {
    const timer = setInterval(tick, ms).unref();
    return () => {
      clearInterval(timer);
    };
  },
};

/** Starts read-worker.ts on a thread of its own. */
export function readWorker(start: ReaderStart): StartThread {
  return (ears) => {
    const worker = new Worker(new URL("./read-worker.ts", import.meta.url), {
      workerData: start,
      env: readWorkerEnv(),
      execArgv: [],
      resourceLimits: HEAP,
    });
    worker.on("message", ears.message);
    // Such as running out of memory. Without a listener it would stop the whole server.
    worker.on("error", (error) => {
      log("error", "read_worker_failed", { error: errorName(error) });
    });
    worker.on("exit", ears.ended);
    return {
      send: (message) => {
        worker.postMessage(message);
      },
      stop: () => {
        void worker.terminate();
      },
    };
  };
}

export interface ThreadLimits {
  /** How often each thread must show it still runs, and how long it may stay silent. */
  readonly pingMs: number;
  readonly silentMs: number;
  /** The wait before a thread that ended is replaced. It doubles with each that ends in a minute. */
  readonly restartMs: number;
  /** How many may end in a minute before none is started for `pauseMs`. */
  readonly mostEnds: number;
  readonly pauseMs: number;
  /** How long they may take to end by themselves when the server stops. */
  readonly closeMs: number;
}

export const THREAD_LIMITS: ThreadLimits = {
  pingMs: 5000,
  silentMs: 30_000,
  restartMs: 1000,
  mostEnds: 5,
  pauseMs: 5 * 60_000,
  closeMs: 5000,
};

const MINUTE_MS = 60_000;

interface ThreadsOptions {
  readonly size: number;
  readonly start: StartThread;
  readonly clock: ThreadClock;
  readonly limits: ThreadLimits;
  /** What a thread sent about a job or for the log, once checked. */
  readonly heard: (thread: ReadThread, message: Message) => void;
  readonly ended: (thread: ReadThread) => void;
  /** Whether any thread takes jobs now, each time that changes. */
  readonly serving: (yes: boolean) => void;
}

interface Kept {
  readonly thread: ReadThread;
  heardAt: number;
  ready: boolean;
}

export class ReadThreads {
  private readonly options: ThreadsOptions;
  private readonly kept = new Set<Kept>();
  /** Wakes who waits for a thread that takes jobs, or for news that none will come. */
  private readonly waiting = new Set<() => void>();
  /** When threads ended in the last minute. */
  private ends: number[] = [];
  private started = false;
  private closing = false;
  private cancelRestart: (() => void) | undefined;
  private stopPings: (() => void) | undefined;
  private allEnded: (() => void) | undefined;

  constructor(options: ThreadsOptions) {
    this.options = options;
  }

  /** The threads that take jobs. */
  ready(): ReadThread[] {
    return [...this.kept].filter(({ ready }) => ready).map(({ thread }) => thread);
  }

  /** Resolves once a thread takes jobs, none will for minutes, or `ms` pass. */
  async whenReady(ms: number): Promise<void> {
    if (this.closing || this.ready().length > 0) {
      return;
    }
    const woken = Promise.withResolvers<undefined>();
    const wake = () => {
      woken.resolve(undefined);
    };
    this.waiting.add(wake);
    const cancel = this.options.clock.after(ms, wake);
    await woken.promise;
    cancel();
    this.waiting.delete(wake);
  }

  start(): void {
    const { clock, limits } = this.options;
    this.started = true;
    this.stopPings = clock.every(limits.pingMs, () => {
      this.ping();
    });
    this.fill();
  }

  tell(message: ToReader): void {
    for (const { thread } of this.kept) {
      thread.send(message);
    }
  }

  /** Asks each to end by itself, and stops those that don't in time. */
  async close(): Promise<void> {
    this.closing = true;
    this.stopPings?.();
    this.cancelRestart?.();
    this.wake();
    if (this.kept.size === 0) {
      return;
    }
    const done = Promise.withResolvers<undefined>();
    this.allEnded = () => {
      done.resolve(undefined);
    };
    this.tell({ type: "close" });
    const { clock, limits } = this.options;
    const cancel = clock.after(limits.closeMs, () => {
      for (const { thread } of this.kept) {
        thread.stop();
      }
    });
    await done.promise;
    cancel();
  }

  private wake(): void {
    for (const wake of this.waiting) {
      wake();
    }
  }

  /** Starts the next thread, unless one is starting, all run, or it is too soon after one ended. */
  private fill(): void {
    const { size, start, clock } = this.options;
    const held = !this.started || this.closing || this.cancelRestart !== undefined;
    if (held || this.kept.size >= size || [...this.kept].some(({ ready }) => !ready)) {
      return;
    }
    const thread = start({
      message: (raw) => {
        this.hear(entry, raw);
      },
      ended: () => {
        this.end(entry);
      },
    });
    const entry: Kept = { thread, heardAt: clock.now(), ready: false };
    this.kept.add(entry);
  }

  private hear(entry: Kept, raw: unknown): void {
    entry.heardAt = this.options.clock.now();
    if (!Value.Check(FromReader, raw)) {
      log("error", "read_worker_bad_message");
      entry.thread.stop();
    } else if (raw.type === "ready") {
      this.takesJobs(entry);
    } else {
      this.options.heard(entry.thread, raw);
    }
  }

  private takesJobs(entry: Kept): void {
    const first = this.ready().length === 0;
    entry.ready = true;
    log("info", "read_worker_started", { running: this.ready().length });
    if (first) {
      this.options.serving(true);
    }
    this.wake();
    this.fill();
  }

  private end(entry: Kept): void {
    this.kept.delete(entry);
    if (entry.ready && this.ready().length === 0) {
      this.options.serving(false);
    }
    this.options.ended(entry.thread);
    if (!this.closing) {
      this.restart();
    } else if (this.kept.size === 0) {
      this.allEnded?.();
    }
  }

  /** Waits a moment before the next start, or minutes when threads keep ending. */
  private restart(): void {
    const { clock, limits } = this.options;
    const now = clock.now();
    this.ends = [...this.ends.filter((at) => now - at < MINUTE_MS), now];
    const ended = this.ends.length;
    this.cancelRestart?.();
    const next = (ms: number) => {
      this.cancelRestart = clock.after(ms, () => {
        this.cancelRestart = undefined;
        this.fill();
      });
    };
    if (ended < limits.mostEnds) {
      log("warn", "read_worker_ended", { in_last_minute: ended });
      next(limits.restartMs * 2 ** (ended - 1));
      return;
    }
    log("error", "read_workers_paused", { in_last_minute: ended });
    this.ends = [];
    next(limits.pauseMs);
    this.wake();
  }

  private ping(): void {
    const { clock, limits } = this.options;
    for (const { thread, heardAt } of this.kept) {
      if (clock.now() - heardAt > limits.silentMs) {
        log("error", "read_worker_silent");
        thread.stop();
      } else {
        thread.send({ type: "ping" });
      }
    }
  }
}
