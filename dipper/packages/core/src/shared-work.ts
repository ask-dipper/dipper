// Work that several requests share while it runs, and while it waits for its turn. Nothing is kept
// once it has ended.
import { Busy, hearingWaits, waitListener, type OnWait } from "./gate.ts";
import { callerStopped, untilAborted } from "./in-turn.ts";

/**
 * Joins work that runs for the same key, or starts it. The key must name everything the result
 * depends on, above all whose access it was made with: each request that gives the same gets the
 * same result. The work belongs to no one request, so `start` must watch the signal it is given, not
 * a caller's: a caller that stops waiting leaves the work to the others, and only once the last one
 * has does that signal fire. The work may wait for a turn once, before it does anything else. Whoever
 * joined it may start one more when it is refused that turn, since it was in line for longer than
 * they were.
 */
type SharedWork<T> = (
  key: string,
  signal: AbortSignal | undefined,
  start: (signal: AbortSignal) => Promise<T>,
) => Promise<T>;

/** A caller of the work, and what to call once its wait ends, while there is one. */
interface Hearer {
  readonly onWait: OnWait;
  ended?: (() => void) | undefined;
}

function endWait(hearer: Hearer): void {
  hearer.ended?.();
  hearer.ended = undefined;
}

/** Whether the work is new enough to join, and who hears that it waits for its turn. */
function createTurn(joinedWithinMs: number) {
  const hearers = new Set<Hearer>();
  let since = performance.now();
  let waiting = false;
  return {
    joinable: () => waiting || performance.now() - since < joinedWithinMs,
    /**
     * A caller's own time stands still while the work waits, whoever's request began it. Returns
     * what to call once the caller leaves, since the work may go on waiting for the others.
     */
    tell: (onWait: OnWait | undefined): (() => void) => {
      if (onWait === undefined) {
        return () => undefined;
      }
      const hearer: Hearer = { onWait, ended: waiting ? onWait() : undefined };
      hearers.add(hearer);
      return () => {
        hearers.delete(hearer);
        endWait(hearer);
      };
    },
    onWait: () => {
      waiting = true;
      for (const hearer of hearers) {
        hearer.ended = hearer.onWait();
      }
      return () => {
        waiting = false;
        since = performance.now();
        hearers.forEach(endWait);
      };
    },
  };
}

interface Run<T> {
  readonly result: Promise<T>;
  readonly turn: ReturnType<typeof createTurn>;
  /** Stops the work once nobody waits for it. */
  readonly stop: AbortController;
  callers: number;
}

/**
 * One kind of work, whose results nobody may change, since others hold the same ones. Work that has
 * run for `joinedWithinMs` since it got its turn is not joined any more.
 */
export function sharedWork<T>({ joinedWithinMs = Infinity } = {}): SharedWork<T> {
  const running = new Map<string, Run<T>>();

  /** Lets nobody join the work any more. A later one may have taken its place already. */
  function forget(key: string, stop: AbortController): void {
    if (running.get(key)?.stop === stop) {
      running.delete(key);
    }
  }

  function begin(key: string, start: (signal: AbortSignal) => Promise<T>): Run<T> {
    const stop = new AbortController();
    const turn = createTurn(joinedWithinMs);
    const result = hearingWaits(turn.onWait, async () => start(stop.signal)).finally(() => {
      forget(key, stop);
    });
    const run = { result, turn, stop, callers: 0 };
    running.set(key, run);
    return run;
  }

  async function join(key: string, run: Run<T>, signal: AbortSignal | undefined): Promise<T> {
    run.callers += 1;
    const leave = run.turn.tell(waitListener());
    try {
      return await untilAborted(run.result, signal);
    } finally {
      leave();
      run.callers -= 1;
      if (run.callers === 0) {
        // Forgotten first, so that nobody joins work that was stopped.
        forget(key, run.stop);
        run.stop.abort();
      }
    }
  }

  const share = async (asked: Parameters<SharedWork<T>>, mayAskAgain: boolean): Promise<T> => {
    const [key, signal, start] = asked;
    if (signal?.aborted === true) {
      throw callerStopped(signal.reason);
    }
    const latest = running.get(key);
    if (latest?.turn.joinable() !== true) {
      return join(key, begin(key, start), signal);
    }
    try {
      return await join(key, latest, signal);
    } catch (error) {
      // The work had been in line since before this caller came, so its refusal isn't theirs yet.
      if (mayAskAgain && error instanceof Busy) {
        return share(asked, false);
      }
      throw error;
    }
  };

  return async (...asked) => share(asked, true);
}
