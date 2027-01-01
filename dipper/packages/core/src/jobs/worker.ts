// Keeps jobs going on a server: looks often, and does a few side by side so a slow one holds up no
// other. Slow jobs have places of their own beside those lanes.
import { attended, claim, perform, type Jobs } from "./run.ts";

export interface Worker {
  /** Takes nothing new, tells slow jobs to stop, and gives what is under way this long to finish. */
  readonly stop: (graceMs: number) => Promise<void>;
}

interface WorkerOptions {
  /** Told of a failure to reach the store. The next look tries again. */
  readonly report: (error: unknown) => void;
  readonly lanes?: number;
  /** How long whoever starts a job may wait for it to be taken. */
  readonly everyMs?: number;
}

export function startWorker(k: Jobs, { report, lanes = 4, everyMs = 250 }: WorkerOptions): Worker {
  const stopping = new AbortController();
  const { signal } = stopping;
  const going = new Set<Promise<void>>();
  let quick = 0;
  attended.add(k.store);
  const take = async (): Promise<void> => {
    while (!signal.aborted) {
      const taken = await claim(k, { quick: quick < lanes, slow: true });
      if (taken === undefined) {
        return;
      }
      const lane = taken.job.slow ? 0 : 1;
      quick += lane;
      const work = perform(k, taken, signal)
        .catch(report)
        .finally(() => {
          quick -= lane;
          going.delete(work);
        });
      going.add(work);
    }
  };
  /** Waits, for no longer than it takes to be stopped. */
  const rest = async (ms: number, ends: Promise<unknown>): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const time = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    await Promise.race([time, ends]);
    clearTimeout(timer);
  };
  const stopped = Promise.withResolvers<undefined>();
  const look = async (): Promise<void> => {
    while (!signal.aborted) {
      await take().catch(report);
      await rest(everyMs, stopped.promise);
    }
  };
  const looking = look();
  return {
    stop: async (graceMs) => {
      stopping.abort();
      stopped.resolve(undefined);
      await looking;
      await rest(graceMs, Promise.all(going));
      attended.delete(k.store);
    },
  };
}
