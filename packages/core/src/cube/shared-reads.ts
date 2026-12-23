// Reads of Cube that several requests share while they run. When many people open the same page,
// Cube then answers what is the same for all of them once. Nothing is kept after a read ends, so
// a request never gets an answer from before the read it joined began.
import { createHash } from "node:crypto";
import { Busy, hearingWaits, waitListener, type OnWait } from "../gate.ts";
import { callerStopped, untilAborted } from "../in-turn.ts";
import { onRepoWrite } from "../repo/writes.ts";

/** Where a read goes: which Cube, signed with which secret, and which model it answers from. */
interface Asked {
  readonly apiUrl: string;
  readonly secret: string;
  readonly draft?: string;
}

/**
 * How long a read may have run and still be joined. One that hangs then holds up only those who
 * asked at about the same time, and asking again gets an answer. Its wait for a turn doesn't
 * count: nothing is read until the turn comes, and a second read would only make the line longer.
 */
const JOINED_WITHIN_MS = 5000;

let epoch = 0;

/**
 * Has every later request start its own reads, not join one that may have begun before a change
 * to the client repo. Someone who just published then sees what they published.
 */
export function newSharedReads(): void {
  epoch += 1;
}

onRepoWrite(newSharedReads);

/**
 * Joins a read that recently started for the same thing, or starts one. `what` must name everything
 * the answer depends on besides `cube`, above all whose access it was read with: each request
 * that gives the same gets the same answer. The read belongs to no one request, so `start` must
 * watch the signal it is given, not a caller's: a caller that stops waiting leaves the read to the
 * others, and only once the last one has does that signal fire. The read may wait for a turn once,
 * before it asks for what it returns. Whoever joined it may start one more when it is refused that
 * turn, since it was in line for longer than they were.
 */
type SharedRead<T> = (
  cube: Asked,
  what: readonly string[],
  signal: AbortSignal | undefined,
  start: (signal: AbortSignal) => Promise<T>,
) => Promise<T>;

/** A caller of a read, and what to call once its wait ends, while there is one. */
interface Hearer {
  readonly onWait: OnWait;
  ended?: (() => void) | undefined;
}

function endWait(hearer: Hearer): void {
  hearer.ended?.();
  hearer.ended = undefined;
}

/** Whether a read is new enough to join, and who hears that it waits for its turn. */
function createTurn() {
  const hearers = new Set<Hearer>();
  let since = performance.now();
  let waiting = false;
  return {
    joinable: () => waiting || performance.now() - since < JOINED_WITHIN_MS,
    /**
     * A caller's own time stands still while the read waits, whoever's request began it. Returns
     * what to call once the caller leaves, since the read may go on waiting for the others.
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
  readonly read: Promise<T>;
  readonly turn: ReturnType<typeof createTurn>;
  /** Stops the read once nobody waits for it. */
  readonly stop: AbortController;
  callers: number;
}

/** One kind of read, whose results nobody may change, since others hold the same ones. */
export function sharedReads<T>(): SharedRead<T> {
  const running = new Map<string, Run<T>>();

  /** Lets nobody join the read any more. A later one may have taken its place already. */
  function forget(key: string, stop: AbortController): void {
    if (running.get(key)?.stop === stop) {
      running.delete(key);
    }
  }

  function begin(key: string, start: (signal: AbortSignal) => Promise<T>): Run<T> {
    const stop = new AbortController();
    const turn = createTurn();
    const read = hearingWaits(turn.onWait, async () => start(stop.signal)).finally(() => {
      forget(key, stop);
    });
    const run = { read, turn, stop, callers: 0 };
    running.set(key, run);
    return run;
  }

  async function join(key: string, run: Run<T>, signal: AbortSignal | undefined): Promise<T> {
    run.callers += 1;
    const leave = run.turn.tell(waitListener());
    try {
      return await untilAborted(run.read, signal);
    } finally {
      leave();
      run.callers -= 1;
      if (run.callers === 0) {
        // Forgotten first, so that nobody joins a read that was stopped.
        forget(key, run.stop);
        run.stop.abort();
      }
    }
  }

  const share = async (asked: Parameters<SharedRead<T>>, mayAskAgain: boolean): Promise<T> => {
    const [{ apiUrl, secret, draft }, what, signal, start] = asked;
    if (signal?.aborted === true) {
      throw callerStopped(signal.reason);
    }
    const signer = createHash("sha256").update(secret).digest("base64");
    const key = JSON.stringify([epoch, apiUrl, signer, draft ?? null, what]);
    const latest = running.get(key);
    if (latest?.turn.joinable() !== true) {
      return join(key, begin(key, start), signal);
    }
    try {
      return await join(key, latest, signal);
    } catch (error) {
      // The read had been in line since before this caller came, so its refusal isn't theirs yet.
      if (mayAskAgain && error instanceof Busy) {
        return share(asked, false);
      }
      throw error;
    }
  };

  return async (...asked) => share(asked, true);
}
