// The state of something the page fetches: loading, loaded, or failed with a message to show.
import type { ErrorCode } from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Value } from "typebox/value";
import { ApiError } from "../api.ts";
import { useWrites } from "./change-signal.ts";

export type Load<T> =
  | { readonly state: "loading" }
  | { readonly state: "loaded"; readonly value: T }
  | {
      readonly state: "failed";
      readonly message: string;
      /** The command's error code, such as restricted, when it sent one. */
      readonly code?: string | undefined;
      readonly retry?: () => void;
    };

export const LOADING: Load<never> = { state: "loading" };

type Failed = Extract<Load<never>, { readonly state: "failed" }>;

/** The failed state for an error. Only Dipper's own messages are shown as they are. */
function failed(error: unknown): Failed {
  if (!(error instanceof ApiError)) {
    return { state: "failed", message: "Something went wrong." };
  }
  const { message, code } = error;
  return { state: "failed", message, code };
}

/** The message to show for a failure. Only Dipper's own messages are shown as they are. */
export function errorMessage(error: unknown): string {
  return failed(error).message;
}

/** Whether a command refused with this code. */
export const hasCode = (error: unknown, code: ErrorCode): boolean =>
  error instanceof ApiError && error.code === code;

/** The answer, or undefined where the command refuses, as for something gone or locked. */
export async function orNone<T>(answer: Promise<T>): Promise<T | undefined> {
  try {
    return await answer;
  } catch (error) {
    if (error instanceof ApiError) {
      return undefined;
    }
    throw error;
  }
}

/** A loaded list. One that hasn't loaded, or failed, is empty. */
export const listOf = <T>(load: Load<readonly T[]>): readonly T[] =>
  load.state === "loaded" ? load.value : [];

/** Settles a promise into a Load. */
export async function settle<T>(promise: Promise<T>): Promise<Load<T>> {
  try {
    return { state: "loaded", value: await promise };
  } catch (error) {
    return failed(error);
  }
}

/** One answer to `load`, from the `source` that gave it, on the `attempt` it was asked on. */
type Read<T> = (signal: AbortSignal) => Promise<T>;

interface Answer<T> {
  readonly source: Read<T>;
  readonly attempt: number;
  readonly load: Load<T>;
}

/**
 * The answer to keep. A read again after a write keeps what the page shows when the new answer is
 * the same, so nothing draws again, or failed, so a passing problem doesn't blank the page.
 */
function kept<T>(
  before: Answer<T> | undefined,
  next: Answer<T>,
  keepEqual: boolean,
): Answer<T> | undefined {
  const again = before?.source === next.source && before.attempt === next.attempt;
  if (!again || before.load.state !== "loaded") {
    return next;
  }
  const same =
    keepEqual && next.load.state === "loaded" && Value.Equal(before.load.value, next.load.value);
  return same || next.load.state === "failed" ? before : next;
}

interface Poll<T> {
  readonly ticks: number;
  /** Poll on every new tick while the last accepted response is busy. */
  readonly busy: (value: T) => boolean;
  /** Poll this often in ticks while idle. Omit to skip idle polls. */
  readonly idleEvery?: number;
  /** Another view's activity also calls for fast polling. */
  readonly alsoBusy?: boolean;
}

export interface LoadOptions<T> {
  /**
   * Whether `load` runs again, quietly, after the agent changes something (change-signal.ts).
   * Leave it on unless reading has a cost of its own, as app.get counts an open.
   */
  readonly followWrites?: boolean;
  /**
   * A count that makes `load` run again, quietly, each time it changes: a page that reads again
   * on its own passes useRefreshes' (refresh.ts).
   */
  readonly again?: number;
  readonly poll?: Poll<T>;
  /** False for a screen that needs to retire local edits after a fresh server reply. */
  readonly keepEqual?: boolean;
}

/** A change of pace never starts a read by itself. Only a new tick can do that. */
function usePollTick<T>(poll: Poll<T> | undefined, load: Load<T>): number {
  const ticks = poll?.ticks ?? 0;
  const [seen, setSeen] = useState({ ticks, requested: 0 });
  if (poll === undefined || ticks === seen.ticks) {
    return seen.requested;
  }
  const every = poll.idleEvery;
  const due =
    poll.alsoBusy === true ||
    (load.state === "loaded" && poll.busy(load.value)) ||
    (every !== undefined && Math.floor(ticks / every) > Math.floor(seen.ticks / every));
  const requested = due ? ticks : seen.requested;
  setSeen({ ticks, requested });
  return requested;
}

/**
 * Runs `load` and returns its state, or stays loading and reads nothing while there is no `load`
 * yet. A new `load` function, such as one from useCallback with new dependencies, loads again, and
 * a slower earlier answer never replaces a newer one. A failure comes with `retry`, which runs
 * `load` again. After the agent changes something it runs `load` again too, and whenever `again`
 * changes, showing the old answer until the new one comes.
 */
export function useLoad<T>(load: Read<T> | undefined, options: LoadOptions<T> = {}): Load<T> {
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState<Answer<T>>();
  const writes = useWrites();
  const followed = options.followWrites === false ? 0 : writes;
  const keepEqual = options.keepEqual !== false;
  const current =
    load !== undefined && done?.source === load && done.attempt === attempt ? done.load : LOADING;
  const tick = usePollTick(options.poll, current);
  useEffect(() => {
    if (load === undefined) {
      return undefined;
    }
    const read = new AbortController();
    void settle(load(read.signal)).then((result) => {
      if (!read.signal.aborted) {
        setDone((before) => kept(before, { source: load, attempt, load: result }, keepEqual));
      }
    });
    return () => {
      read.abort();
    };
  }, [load, attempt, followed, options.again, tick, keepEqual]);
  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);
  return useMemo(
    () => (current.state === "failed" ? { ...current, retry } : current),
    [current, retry],
  );
}
