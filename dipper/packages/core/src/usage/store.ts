// Where usage events and their daily totals live, and the log commands record through.
import type { RecentApp, UsageEvent, UsageLog } from "./events.ts";
import type { DailyTotal } from "./rollup.ts";

/** The usage tables: Postgres on a stack (sql.ts), or memory where there is none (memory.ts). */
export interface UsageStore {
  readonly insert: (event: UsageEvent) => Promise<void>;
  /** The apps the person opened since the instant, most recently opened first. */
  readonly opened: (person: string, since: string) => Promise<RecentApp[]>;
  /** The daily totals from one UTC day up to, but not including, another. */
  readonly totals: (from: string, before: string) => Promise<DailyTotal[]>;
  /**
   * The nightly rollup, for the UTC day it runs on: totals the finished days from the newest day
   * the totals hold, then deletes the events older than 90 days (rollup.ts). Memory only deletes.
   */
  readonly rollUp: (today: string) => Promise<void>;
}

/**
 * The log commands record through. Recording doesn't wait for the write, and a write that fails
 * goes to `report`, never to the command or its caller.
 */
export function usageLog(
  store: UsageStore,
  report: (error: unknown) => void,
): UsageLog & { readonly settled: () => Promise<void> } {
  const writing = new Set<Promise<void>>();
  return {
    record: (event) => {
      const write = Promise.resolve()
        .then(async () => store.insert(event))
        .catch(report)
        .finally(() => writing.delete(write));
      writing.add(write);
    },
    opened: store.opened,
    totals: store.totals,
    settled: async () => {
      await Promise.all(writing);
    },
  };
}
