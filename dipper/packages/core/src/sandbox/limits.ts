// A code run's limits (concept/sandbox.md#security): starting values, to tune. A run over one
// stops and says which.

import { ACCEPTED } from "../past-limit.ts";

export interface Limits {
  /**
   * How long a run may take, from starting its container to its last line, less the time commands
   * it calls wait for their turn.
   */
  readonly ms: number;
  /** The most of that waiting that isn't counted, which bounds how long a run keeps its container. */
  readonly waitMs: number;
  /** How many commands a run may call. */
  readonly calls: number;
  /** How many bytes of command results a run may read. */
  readonly bytesIn: number;
  /** The longest line a run may write, which bounds what goes back to the AI model. */
  readonly bytesOut: number;
}

export const LIMITS: Limits = {
  ms: 60_000,
  // With its own minute, as long as the next script waits for a container (turns.ts).
  waitMs: 60_000,
  calls: 100,
  bytesIn: 10 * 1024 * 1024,
  bytesOut: 1024 * 1024,
};

/** For a script the person accepted past those (past-limit.ts), as a saved function's own run has. */
export const LONGER: Limits = {
  ...{ ...LIMITS, ms: ACCEPTED.scriptMs },
  ...{ calls: 1000, bytesIn: 100 * 1024 * 1024 },
};

/** What each run's container gets. */
export const CONTAINER = { cpus: 2, memory: "2g", pids: 64, scratch: "64m" } as const;
