// Results kept in memory by a hash of all they come from, so nothing here goes stale. Work for a
// result that is on its way is shared too. Failures are not kept.
import { untilAborted } from "../../in-turn.ts";
import { deepFreeze } from "../../repo/live-files.ts";

interface Limits {
  readonly results: number;
  /** In characters of JSON. */
  readonly size: number;
}

interface Run<T> {
  readonly result: Promise<T>;
  /** Stops the work once nobody waits for it. */
  readonly stop: AbortController;
  waiting: number;
}

export interface Work<T> {
  /** Waits for a turn, runs what it is given, and ends the turn once that has ended. */
  readonly turn: (run: () => Promise<T>) => Promise<T>;
  /** Works the result out. The signal fires once everyone who asked for it has stopped waiting. */
  readonly compute: (signal: AbortSignal) => Promise<T>;
}

/** What is kept, within the limits. */
function keptResults<T extends object>(limits: Limits) {
  // The least recently used first.
  const kept = new Map<string, { readonly value: T; readonly size: number }>();
  let used = 0;
  return {
    get: (key: string): T | undefined => {
      const found = kept.get(key);
      if (found !== undefined) {
        kept.delete(key);
        kept.set(key, found);
      }
      return found?.value;
    },
    add: (key: string, value: T): void => {
      const size = JSON.stringify(value).length;
      if (size > limits.size || kept.has(key)) {
        return;
      }
      kept.set(key, { value, size });
      used += size;
      for (const [oldest, { size: freed }] of kept) {
        if (kept.size <= limits.results && used <= limits.size) {
          break;
        }
        kept.delete(oldest);
        used -= freed;
      }
    },
  };
}

/** Everyone who asks for a key gets the same frozen result. */
export function rememberedResults<T extends object>(
  limits: Limits,
): (key: string, signal: AbortSignal | undefined, work: Work<T>) => Promise<T> {
  const kept = keptResults<T>(limits);
  const running = new Map<string, Run<T>>();

  async function join(key: string, run: Run<T>, signal: AbortSignal | undefined): Promise<T> {
    run.waiting += 1;
    try {
      return await untilAborted(run.result, signal);
    } finally {
      run.waiting -= 1;
      if (run.waiting === 0) {
        running.delete(key);
        run.stop.abort();
      }
    }
  }

  /** The result where it is kept or on its way. */
  function known(key: string, signal: AbortSignal | undefined): Promise<T> | undefined {
    const found = kept.get(key);
    if (found !== undefined) {
      return Promise.resolve(found);
    }
    const run = running.get(key);
    return run === undefined ? undefined : join(key, run, signal);
  }

  async function begin(
    key: string,
    signal: AbortSignal | undefined,
    compute: Work<T>["compute"],
  ): Promise<T> {
    const stop = new AbortController();
    const result = compute(stop.signal).then((value) => {
      deepFreeze(value);
      kept.add(key, value);
      return value;
    });
    const run = { result, stop, waiting: 0 };
    running.set(key, run);
    try {
      return await join(key, run, signal);
    } finally {
      // The turn lasts as long as the work, which goes on while anyone else waits for it.
      await Promise.allSettled([result]);
    }
  }

  return async (key, signal, { turn, compute }) =>
    // Look again when the turn comes, as someone else may have asked for the same meanwhile. Nobody
    // joins work that has yet to get its turn, so nobody waits behind another person's line.
    known(key, signal) ?? turn(async () => known(key, signal) ?? begin(key, signal, compute));
}
