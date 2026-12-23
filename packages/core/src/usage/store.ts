// Where usage events and their daily totals live, and the log commands record through.
import { refused } from "../db/sql.ts";
import type { RecentApp, UsageEvent, UsageLog } from "./events.ts";

/** The usage tables: Postgres on a stack (sql.ts), or memory where there is none (memory.ts). */
export interface UsageStore {
  /** Writes the events in one statement: all of them, or none when it rejects. */
  readonly insert: (events: readonly UsageEvent[]) => Promise<void>;
  /** The apps the person opened since the instant, most recently opened first. */
  readonly opened: (person: string, since: string) => Promise<RecentApp[]>;
  /**
   * The nightly rollup, for the UTC day it runs on: totals the finished days from the newest day
   * the totals hold, then deletes the events older than 90 days (rollup.ts). Memory only deletes.
   */
  readonly rollUp: (today: string) => Promise<void>;
}

/** The most events one statement writes. */
const MAX_BATCH = 500;

/** The most events that wait to be written, so a database that is down can't use up memory. */
const MAX_WAITING = 10_000;

/**
 * The log commands record through. Recording doesn't wait for the write, and a write that fails
 * goes to `report`, never to the command or its caller. One write runs at a time, so recording
 * takes one of the database's few connections however many commands run: events that arrive
 * meanwhile go together in the next.
 */
export function usageLog(
  store: UsageStore,
  report: (error: unknown) => void,
): UsageLog & { readonly settled: () => Promise<void> } {
  const waiting: UsageEvent[] = [];
  let writing: Promise<void> | undefined;
  let dropping = false;

  const write = async (events: readonly UsageEvent[]): Promise<void> => {
    try {
      await store.insert(events);
    } catch (error) {
      // After a lost connection the events may have been written, so writing them again could
      // count them twice.
      if (events.length === 1 || !refused(error)) {
        report(error);
        return;
      }
      // One of them can't be written. Alone, it can't lose the others.
      for (const event of events) {
        await write([event]);
      }
    }
  };

  const writeWaiting = async (): Promise<void> => {
    while (waiting.length > 0) {
      await write(waiting.splice(0, MAX_BATCH));
    }
    writing = undefined;
    dropping = false;
  };

  return {
    record: (event) => {
      if (waiting.length < MAX_WAITING) {
        waiting.push(event);
        writing ??= writeWaiting();
      } else if (!dropping) {
        dropping = true;
        report(new Error("Too many usage events are waiting, so new ones aren't recorded."));
      }
    },
    opened: store.opened,
    settled: async () => writing,
  };
}
