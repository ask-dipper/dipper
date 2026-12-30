// How long SQL over rows may run (concept/datasets.md#derived-datasets). Only a running statement
// uses the time up, so SQL that waited its turn isn't refused as slow.
import { duration } from "../duration.ts";
import type { CommandError } from "../errors.ts";
import { overLimit } from "../past-limit.ts";

export const TIME_LIMIT_MS = 30_000;

export interface SqlTime {
  /** The whole limit, which the SQL is told it went past. */
  readonly limitMs: number;
  /** Throws once the limit is used up. */
  readonly check: () => void;
  /** Runs a statement, told how much of the limit is left, and counts how long it took. */
  readonly spend: <T>(statement: (leftMs: number) => Promise<T>) => Promise<T>;
}

/** The error for SQL that ran past the limit, whether it was stopped or never got a turn. */
export function tooSlow(limitMs: number, options?: ErrorOptions): CommandError {
  return overLimit(`The SQL took longer than ${duration(limitMs)}. Simplify it.`, options);
}

/** One limit, for one statement or for several that share it. */
export function sqlTime(
  limitMs = TIME_LIMIT_MS,
  /** Milliseconds from some fixed point. */
  clock = () => performance.now(),
): SqlTime {
  let spentMs = 0;
  const check = () => {
    if (spentMs >= limitMs) {
      throw tooSlow(limitMs);
    }
  };
  return {
    limitMs,
    check,
    spend: async (statement) => {
      check();
      const started = clock();
      try {
        return await statement(limitMs - spentMs);
      } finally {
        spentMs += clock() - started;
      }
    },
  };
}
