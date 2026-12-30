// Keeps work moving on a server: looks every second, and at once when the bell rings, and does a
// few runs side by side so a slow one holds up no other. Long work has places of its own beside those.
import { attended, claimNext, perform, recover } from "./steps.ts";
import type { Kernel } from "./types.ts";

export interface Worker {
  /** Takes nothing new, tells long work to stop, and gives what is under way this long to finish. */
  readonly stop: (graceMs: number) => Promise<void>;
}

interface WorkerOptions {
  /** Told of a failure to reach the store. The next look tries again. */
  readonly report: (error: unknown) => void;
  readonly lanes?: number;
  readonly everyMs?: number;
}

export function startWorker(
  k: Kernel,
  { report, lanes = 4, everyMs = 1000 }: WorkerOptions,
): Worker {
  const stopping = new AbortController();
  let stopped = false;
  const going = new Set<Promise<void>>();
  let short = 0;
  attended.add(k.store);
  const take = async (): Promise<void> => {
    await recover(k);
    while (!stopped) {
      const run = await claimNext(k, short >= lanes);
      if (run === undefined) {
        return;
      }
      const lane = k.tasks.get(run.task)?.room === undefined ? 1 : 0;
      short += lane;
      const work = perform(k, run, stopping.signal)
        .catch(report)
        .finally(() => {
          short -= lane;
          going.delete(work);
          k.bell.ring();
        });
      going.add(work);
    }
  };
  const look = async (): Promise<void> => {
    while (!stopped) {
      await take().catch(report);
      await k.bell.wait(everyMs);
    }
  };
  const looking = look();
  return {
    stop: async (graceMs) => {
      stopped = true;
      stopping.abort();
      k.bell.ring();
      await looking;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const grace = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, graceMs);
      });
      await Promise.race([Promise.all(going), grace]);
      clearTimeout(timer);
      attended.delete(k.store);
    },
  };
}
