// What the modules that call an outside service (Cube, Dagster, GitHub) share: a request's
// time limit joined to the caller's signal, and the error a request that never got a reply gets.
import { CommandError, type ErrorCode, type Explained } from "./errors.ts";

/** The caller's signal, if any, that also aborts after `ms`. */
export function within(ms: number, signal: AbortSignal | undefined): AbortSignal {
  return AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]);
}

/** True when a request ran out of time, rather than failing or being stopped by its caller. */
export function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

/** How a service's failures read. */
export interface Upstream {
  /** The service's name, such as Cube. */
  readonly name: string;
  /** What a request that ran out of time says. */
  readonly timedOut: string | Explained;
  /** Its code, when not upstream. */
  readonly timedOutCode?: ErrorCode;
  /** What a request that couldn't reach the service says. */
  readonly unreachable: string | Explained;
}

/** A timeout or dropped connection, distinct from a cancellation or a refusal. */
export class NoReply extends CommandError {}

/** Why a request got no reply: its caller stopped waiting, it ran out of time, or it failed. */
export function noReply(
  upstream: Upstream,
  error: unknown,
  signal: AbortSignal | undefined,
): CommandError {
  if (signal?.aborted === true) {
    const message = `The caller stopped waiting, so Dipper stopped asking ${upstream.name}.`;
    return new CommandError("upstream", message, { cause: error });
  }
  return isTimeout(error)
    ? new NoReply(upstream.timedOutCode ?? "upstream", upstream.timedOut, { cause: error })
    : new NoReply("upstream", upstream.unreachable, { cause: error });
}
