// The state of something the page fetches: loading, loaded, or failed with a message to show.
import type { ErrorCode } from "@dipper/core/browser";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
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
 * the same, so nothing draws again, or a transient failure occurs. Never keep a result access no longer allows.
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
  if (accessLost(next.load)) {
    return next;
  }
  const same =
    keepEqual && next.load.state === "loaded" && Value.Equal(before.load.value, next.load.value);
  return same || next.load.state === "failed" ? before : next;
}

function accessLost(load: Load<unknown>): boolean {
  return (
    load.state === "failed" &&
    ["not_found", "forbidden", "archived", "restricted", "unauthorized"].includes(load.code ?? "")
  );
}
interface Poll<T> {
  readonly ticks: number;
  /** Poll on every new tick while the last accepted response is busy. */
  readonly busy?: (value: T) => boolean;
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

function pollDue<T>(poll: Poll<T>, load: Load<T>, before: number): boolean {
  const every = poll.idleEvery;
  return (
    poll.alsoBusy === true ||
    (load.state === "loaded" && poll.busy?.(load.value) === true) ||
    (every !== undefined && Math.floor(poll.ticks / every) > Math.floor(before / every))
  );
}

/** A new tick may start a read when the previous one has finished. */
function usePoll<T>(poll: Poll<T> | undefined, load: Load<T>, read: () => void): void {
  const ticks = poll?.ticks ?? 0;
  const last = useRef(ticks);
  const onTick = useEffectEvent((before: number) => {
    if (poll !== undefined && pollDue(poll, load, before)) {
      read();
    }
  });
  useEffect(() => {
    const before = last.current;
    last.current = ticks;
    if (before !== ticks) {
      onTick(before);
    }
  }, [ticks]);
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
  const pending = useRef<AbortController | undefined>(undefined);
  const [done, setDone] = useState<Answer<T>>();
  const writes = useWrites();
  const followed = options.followWrites === false ? 0 : writes;
  const keepEqual = options.keepEqual !== false;
  const current =
    load !== undefined && done?.source === load && done.attempt === attempt ? done.load : LOADING;
  const read = useCallback(() => {
    if (load === undefined || pending.current !== undefined) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    void settle(load(controller.signal)).then((result) => {
      if (!controller.signal.aborted) {
        pending.current = undefined;
        setDone((before) => kept(before, { source: load, attempt, load: result }, keepEqual));
      }
    });
  }, [load, attempt, keepEqual]);
  useEffect(() => {
    read();
    return () => {
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [read, followed, options.again]);
  usePoll(options.poll, current, read);
  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);
  return useMemo(
    () => (current.state === "failed" ? { ...current, retry } : current),
    [current, retry],
  );
}
