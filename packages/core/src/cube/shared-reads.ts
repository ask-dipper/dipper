// Reads of Cube that several requests share while they run. When many people open the same page,
// Cube then answers what is the same for all of them once. Nothing is kept after a read ends, so
// a request never gets an answer from before the read it joined began.
import { createHash } from "node:crypto";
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
 * asked at about the same time, and asking again gets an answer.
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
 * not watch the signal: a caller that stops waiting leaves the read to the others.
 */
type SharedRead<T> = (
  cube: Asked,
  what: readonly string[],
  signal: AbortSignal | undefined,
  start: () => Promise<T>,
) => Promise<T>;

/** One kind of read, whose results nobody may change, since others hold the same ones. */
export function sharedReads<T>(): SharedRead<T> {
  const running = new Map<string, { readonly read: Promise<T>; readonly since: number }>();
  return async ({ apiUrl, secret, draft }, what, signal, start) => {
    if (signal?.aborted === true) {
      throw callerStopped(signal.reason);
    }
    const signer = createHash("sha256").update(secret).digest("base64");
    const key = JSON.stringify([epoch, apiUrl, signer, draft ?? null, what]);
    const now = performance.now();
    const latest = running.get(key);
    if (latest !== undefined && now - latest.since < JOINED_WITHIN_MS) {
      return untilAborted(latest.read, signal);
    }
    const read = start().finally(() => {
      // A later read may have taken this one's place.
      if (running.get(key)?.read === read) {
        running.delete(key);
      }
    });
    running.set(key, { read, since: now });
    return untilAborted(read, signal);
  };
}
