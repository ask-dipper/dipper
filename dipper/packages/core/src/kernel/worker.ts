// Keeps work moving on a server: looks every second, and at once when the bell rings, and does a
// few runs side by side so a slow one holds up no other.
import { claim, perform, recover } from "./steps.ts";
import type { Kernel } from "./types.ts";

export interface Worker {
  /** Takes nothing new, and gives what is under way this long to finish. */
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
  let stopped = false;
  const going = new Set<Promise<void>>();
  const take = async (): Promise<void> => {
    await recover(k);
    while (!stopped && going.size < lanes) {
      const run = await claim(k);
      if (run === undefined) {
        return;
      }
      const work = perform(k, run)
        .catch(report)
        .finally(() => {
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
      k.bell.ring();
      await looking;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const grace = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, graceMs);
      });
      await Promise.race([Promise.all(going), grace]);
      clearTimeout(timer);
    },
  };
}
