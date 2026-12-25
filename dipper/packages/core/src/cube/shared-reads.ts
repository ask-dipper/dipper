// Reads of Cube that several requests share while they run. When many people open the same page,
// Cube then answers what is the same for all of them once. Nothing is kept after a read ends, so
// a request never gets an answer from before the read it joined began.
import { createHash } from "node:crypto";
import { onRepoWrite } from "../repo/writes.ts";
import { sharedWork } from "../shared-work.ts";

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
 * Joins a read that recently started for the same thing, or starts one (shared-work.ts). `what`
 * must name everything the answer depends on besides `cube`, above all whose access it was read with.
 */
type SharedRead<T> = (
  cube: Asked,
  what: readonly string[],
  signal: AbortSignal | undefined,
  start: (signal: AbortSignal) => Promise<T>,
) => Promise<T>;

/** One kind of read, whose results nobody may change, since others hold the same ones. */
export function sharedReads<T>(): SharedRead<T> {
  const share = sharedWork<T>({ joinedWithinMs: JOINED_WITHIN_MS });
  return async ({ apiUrl, secret, draft }, what, signal, start) => {
    const signer = createHash("sha256").update(secret).digest("base64");
    return share(JSON.stringify([epoch, apiUrl, signer, draft ?? null, what]), signal, start);
  };
}
