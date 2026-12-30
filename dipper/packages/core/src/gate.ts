// A fair limit on heavy work, such as SQL in DuckDB or a headless browser. It decides only when
// work runs, never what it reads, so nothing passes between two people through it.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { CommandError } from "./errors.ts";
import { callerStopped } from "./in-turn.ts";
import { needsMainThread } from "./main-thread.ts";

/** Runs the callback after a delay, and returns how to call it off. */
type After = (ms: number, run: () => void) => () => void;

/** Hears that work starts to wait for a slot, and returns what to call once the wait ends. */
export type OnWait = () => () => void;

const listeners = new AsyncLocalStorage<OnWait>();

/** Runs the work, telling `onWait` whenever any part of it waits in a gate, however deep. */
export async function hearingWaits<T>(onWait: OnWait, work: () => Promise<T>): Promise<T> {
  return listeners.run(onWait, work);
}

/** Who hears of the caller's waits, for work it shares with others, which waits for all of them. */
export function waitListener(): OnWait | undefined {
  return listeners.getStore();
}

/** Refused because too much waits, or it waited too long. Nothing was asked, let alone answered. */
export class Busy extends CommandError {}

export interface GateLimits {
  /** What the gate limits, for the log. */
  readonly name: string;
  /** How much of the work runs at a time. */
  readonly slots: number;
  /** How much of it one person may run at a time. */
  readonly perOwner: number;
  /** How much more of it one person may have waiting. */
  readonly waitingPerOwner: number;
  /** How much of it may wait in all. */
  readonly waiting: number;
  /** The longest any of it waits before it is refused. */
  readonly waitMs: number;
  /** Whether the work is only for the main thread, whose slots are then the whole process's. */
  readonly onMain?: true;
  /** Tests pass their own clock. */
  readonly after?: After;
}

export interface Gate {
  /**
   * Runs the work once there is a slot for the person, named by email. A caller that stops waiting
   * leaves the line at once. One that stops later keeps its slot until its work ends, so the work
   * should watch the signal too.
   */
  readonly run: <T>(
    owner: string,
    signal: AbortSignal | undefined,
    work: () => Promise<T>,
  ) => Promise<T>;
  /** A slot now, for nobody in particular, and how to leave it. Undefined while none is free. */
  readonly take: () => (() => void) | undefined;
  /** How much runs and waits now. It names nobody. */
  readonly stats: () => { readonly running: number; readonly waiting: number };
}

/** One person's work: how much runs, and what starts each piece that waits, oldest first. */
interface Owner {
  running: number;
  readonly line: (() => void)[];
}

const timer: After = (ms, run) => {
  const id = setTimeout(run, ms);
  return () => {
    clearTimeout(id);
  };
};

/** The person who gets the next free slot: of those waiting, the first with the least running. */
function nextOf(owners: Iterable<Owner>, perOwner: number): Owner | undefined {
  let next: Owner | undefined;
  for (const owner of owners) {
    const mayStart = owner.line.length > 0 && owner.running < perOwner;
    if (mayStart && (next === undefined || owner.running < next.running)) {
      next = owner;
    }
  }
  return next;
}

/** Counts what runs and waits, and starts what waits as slots free up. */
function createLine({ slots, perOwner, waitingPerOwner, waiting: most }: GateLimits) {
  // In turn: whoever's work just ended goes last. Someone with nothing running or waiting isn't kept.
  const owners = new Map<string, Owner>();
  let running = 0;
  let waiting = 0;

  function start(owner: Owner): void {
    running += 1;
    owner.running += 1;
  }

  function forgetIdle(key: string, owner: Owner): void {
    if (owner.running === 0 && owner.line.length === 0) {
      owners.delete(key);
    }
  }

  return {
    stats: () => ({ running, waiting }),
    ownerOf: (key: string): Owner => owners.get(key) ?? { running: 0, line: [] },
    startNow: (key: string, owner: Owner): boolean => {
      // With a slot free, everyone waiting is at their own limit, so nobody is passed over.
      if (running >= slots || owner.running >= perOwner) {
        return false;
      }
      owners.set(key, owner);
      start(owner);
      return true;
    },
    /** Returns how to leave the line, which says whether `begin` was still in it. */
    join: (key: string, owner: Owner, begin: () => void): (() => boolean) | undefined => {
      if (owner.line.length >= waitingPerOwner || waiting >= most) {
        return undefined;
      }
      owners.set(key, owner);
      owner.line.push(begin);
      waiting += 1;
      return () => {
        const place = owner.line.indexOf(begin);
        if (place === -1) {
          return false;
        }
        owner.line.splice(place, 1);
        waiting -= 1;
        forgetIdle(key, owner);
        return true;
      };
    },
    end: (key: string, owner: Owner): void => {
      running -= 1;
      owner.running -= 1;
      owners.delete(key);
      owners.set(key, owner);
      forgetIdle(key, owner);
      const next = nextOf(owners.values(), perOwner);
      const begin = next?.line.shift();
      if (next !== undefined && begin !== undefined) {
        waiting -= 1;
        // Counted here rather than when the waiter wakes, so nothing else takes the slot first.
        start(next);
        begin();
      }
    },
  };
}

function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw callerStopped(signal.reason);
  }
}

/** A free slot as someone of its own, whom no other work counts against, and how to leave it. */
function takenIn(line: ReturnType<typeof createLine>): (() => void) | undefined {
  const key = randomUUID();
  const owner = line.ownerOf(key);
  let has = line.startNow(key, owner);
  const leave = (): void => {
    if (has) {
      has = false;
      line.end(key, owner);
    }
  };
  return has ? leave : undefined;
}

/**
 * A slot that frees up goes to the waiting person with the least running, and among those to the
 * one whose last work ended longest ago. So with `perOwner` equal to `slots`, one person may use
 * every slot while nobody else waits, and the next to free up goes to whoever comes.
 */
export function createGate(limits: GateLimits): Gate {
  const { name, waitMs, after = timer } = limits;
  const line = createLine(limits);

  function busy(why: string): Busy {
    return new Busy("upstream", "Dipper is busy with other work. Try again in a moment.", {
      cause: new Error(`${name}: ${why}`),
    });
  }

  async function wait(key: string, owner: Owner, signal: AbortSignal | undefined): Promise<void> {
    const turn = Promise.withResolvers<undefined>();
    const leave = line.join(key, owner, () => {
      turn.resolve(undefined);
    });
    if (leave === undefined) {
      throw busy("the line is full");
    }
    const giveUp = (reason: () => CommandError) => {
      if (leave()) {
        turn.reject(reason());
      }
    };
    const onAbort = () => {
      giveUp(() => callerStopped(signal?.reason));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const cancel = after(waitMs, () => {
      giveUp(() => busy(`waited ${String(waitMs)} ms`));
    });
    const waited = listeners.getStore()?.();
    try {
      await turn.promise;
    } finally {
      waited?.();
      cancel();
      signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    run: async (person, signal, work) => {
      if (limits.onMain === true) {
        needsMainThread(name);
      }
      stopIfAborted(signal);
      const key = person.toLowerCase();
      const owner = line.ownerOf(key);
      if (!line.startNow(key, owner)) {
        await wait(key, owner, signal);
      }
      try {
        // The caller may have stopped between the slot freeing up and this running.
        stopIfAborted(signal);
        return await work();
      } finally {
        line.end(key, owner);
      }
    },
    take: () => takenIn(line),
    stats: line.stats,
  };
}
