// Where usage events and their daily totals live, and the log commands record through.
import { refusedValue } from "../db/sql.ts";
import type { DailyTotal, UsageEvent, UsageLog } from "./events.ts";

/** The usage tables: Postgres on a stack (sql.ts), or memory where there is none (memory.ts). */
export interface UsageStore {
  /** Writes the events in one statement: all of them, or none when it rejects. */
  readonly insert: (events: readonly UsageEvent[]) => Promise<void>;
  /** The apps the person opened since the instant, most recently opened first. */
  readonly opened: UsageLog["opened"];
  /** The daily totals from one UTC day up to, but not including, another. */
  readonly totals: (from: string, before: string) => Promise<DailyTotal[]>;
  /** Successful analysis.run events for this person since the instant, for private discovery. */
  readonly recentRefreshes?: UsageLog["recentRefreshes"];
  /** All successful usage events for this person since the instant, for private discovery. */
  readonly recentActivity?: UsageLog["recentActivity"];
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

/** Events that weren't written, and why. It says nothing of the events, so it can be logged. */
export interface LostEvents {
  readonly count: number;
  readonly reason: "write_failed" | "too_many_waiting";
}

/** Told of an error, and the events lost to it. */
type Report = (error: unknown, lost: LostEvents) => void;

/**
 * Counts the events dropped for want of room. The first is reported at once, since the write they
 * wait for may never end, and those after it together, once a write ends.
 */
function dropCount(report: Report) {
  let count = 0;
  let told = false;
  const tell = (): void => {
    if (count > 0) {
      const error = new Error("Too many usage events are waiting, so new ones aren't recorded.");
      report(error, { count, reason: "too_many_waiting" });
      count = 0;
    }
  };
  return {
    add: (): void => {
      count += 1;
      if (!told) {
        told = true;
        tell();
      }
    },
    tell,
    /** Nothing waits any more, so the next event dropped is a first again. */
    caughtUp: (): void => {
      told = false;
    },
  };
}

/**
 * The log commands record through. Recording doesn't wait for the write, and a write that fails
 * goes to `report`, never to the command or its caller. One write runs at a time, so recording
 * takes one of the database's few connections however many commands run: events that arrive
 * meanwhile go together in the next.
 */
export function usageLog(
  store: UsageStore,
  report: Report,
): UsageLog & { readonly settled: () => Promise<void> } {
  const waiting: UsageEvent[] = [];
  let writing: Promise<void> | undefined;
  /** How many of the first waiting events go one at a time, since a value in one was refused. */
  let alone = 0;
  let closing = false;
  const dropped = dropCount(report);

  /** Puts the events back to go one at a time, or reports them as lost. */
  const failed = (error: unknown, events: readonly UsageEvent[]): void => {
    const refused = refusedValue(error);
    if (refused && events.length > 1) {
      // One of them can't be written. Alone, it can't lose the others.
      waiting.unshift(...events);
      alone = events.length;
      return;
    }
    // After a lost connection the events may have been written, so writing them again could count
    // them twice.
    let count = events.length;
    if (!refused) {
      // The next write may fail too, after seconds. So the rest go together again, and a process
      // that is closing doesn't try them.
      alone = 0;
      count += closing ? waiting.splice(0).length : 0;
    }
    report(error, { count, reason: "write_failed" });
  };

  const write = async (events: readonly UsageEvent[]): Promise<void> => {
    try {
      await store.insert(events);
    } catch (error) {
      failed(error, events);
    }
  };

  const writeWaiting = async (): Promise<void> => {
    while (waiting.length > 0) {
      const events = waiting.splice(0, alone > 0 ? 1 : MAX_BATCH);
      alone = Math.max(0, alone - 1);
      await write(events);
      dropped.tell();
    }
    writing = undefined;
    dropped.caughtUp();
  };

  return {
    record: (event) => {
      if (waiting.length < MAX_WAITING) {
        waiting.push(event);
        writing ??= writeWaiting();
      } else {
        dropped.add();
      }
    },
    opened: store.opened,
    totals: store.totals,
    ...(store.recentRefreshes ? { recentRefreshes: store.recentRefreshes } : {}),
    ...(store.recentActivity ? { recentActivity: store.recentActivity } : {}),
    settled: async () => {
      closing = true;
      await writing;
      closing = false;
    },
  };
}
