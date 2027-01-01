import { expect, it } from "bun:test";
import type { UsageEvent } from "./events.ts";
import { memoryUsage } from "./memory.ts";
import { usageLog, type LostEvents, type UsageStore } from "./store.ts";

/** The nth event, named by its command so a test can say which ones were written. */
function event(n: number): UsageEvent {
  return {
    at: "2026-11-18T09:00:00.000Z",
    command: `c${String(n)}`,
    person: "sam@acme.com",
    surface: "web",
    app: null,
    ms: n,
    ok: true,
  };
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from }, (_, i) => from + i);
}

/** Postgres's answer that it can't store a value, as its driver throws it. */
function refusal(): Error {
  return Object.assign(new Error("invalid byte sequence"), { severity: "ERROR", code: "22021" });
}

/** The driver's error once nothing listens. */
function unreachable(): Error {
  return Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
}

/** Keeps what a log reports, to read each error with the events it says were lost. */
function reports() {
  const all: [unknown, LostEvents | undefined][] = [];
  return {
    all,
    report: (error: unknown, lost?: LostEvents): void => {
      all.push([error, lost]);
    },
  };
}

/** How a report counts events whose write failed. */
function failed(count: number): LostEvents {
  return { count, reason: "write_failed" };
}

interface Write {
  readonly events: readonly number[];
  readonly done: () => void;
  readonly fail: (error: Error) => void;
}

/** A store whose writes each wait for the test to finish them. */
function slowStore() {
  const writes: Write[] = [];
  const store: UsageStore = {
    ...memoryUsage(),
    insert: async (events) => {
      const { promise, resolve, reject } = Promise.withResolvers<undefined>();
      writes.push({
        events: events.map(({ ms }) => ms),
        done: () => {
          resolve(undefined);
        },
        fail: reject,
      });
      await promise;
    },
  };
  return { store, writes };
}

/** A store that takes any event but the bad ones, whose statement it refuses whole. */
function pickyStore(bad: readonly number[], error: () => Error) {
  const written: number[] = [];
  const sizes: number[] = [];
  const store: UsageStore = {
    ...memoryUsage(),
    insert: async (events) => {
      await Promise.resolve();
      sizes.push(events.length);
      if (events.some(({ ms }) => bad.includes(ms))) {
        throw error();
      }
      written.push(...events.map(({ ms }) => ms));
    },
  };
  return { store, written, sizes };
}

/** A store whose writes answer in turn as the test says, undefined for one that works. */
function scriptedStore(answers: (Error | undefined)[]) {
  const writes: number[][] = [];
  const store: UsageStore = {
    ...memoryUsage(),
    insert: async (events) => {
      await Promise.resolve();
      writes.push(events.map(({ ms }) => ms));
      const answer = answers.shift();
      if (answer !== undefined) {
        throw answer;
      }
    },
  };
  return { store, writes };
}

/** Lets what a finished write set off run. */
async function soon(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

it("loses only the event the database refuses, and reports it once", async () => {
  const { store, written } = pickyStore([3], refusal);
  const { all, report } = reports();
  const log = usageLog(store, report);
  for (const n of range(0, 6)) {
    log.record(event(n));
  }
  await log.settled();
  expect(written).toEqual([0, 1, 2, 4, 5]);
  expect(all).toEqual([[refusal(), failed(1)]]);
});

it("goes back to writing together once a write fails for another reason", async () => {
  const { store, writes } = scriptedStore([undefined, refusal(), undefined, unreachable()]);
  const { all, report } = reports();
  const log = usageLog(store, report);
  for (const n of range(0, 6)) {
    log.record(event(n));
  }
  await soon();
  expect(writes).toEqual([[0], range(1, 6), [1], [2], [3, 4, 5]]);
  expect(all).toEqual([[unreachable(), failed(1)]]);
});

it("drops the newest events past 10,000 waiting, and reports at once and after a write", async () => {
  const { store, writes } = slowStore();
  const { all, report } = reports();
  const log = usageLog(store, report);
  const counts = (): unknown[] => all.map(([, lost]) => lost);
  const dropped = (count: number): LostEvents => ({ count, reason: "too_many_waiting" });
  const fill = (): void => {
    for (const n of range(0, 10_004)) {
      log.record(event(n));
    }
  };
  const finish = async (from: number): Promise<void> => {
    for (let i = from; i < writes.length; i += 1) {
      writes[i]?.done();
      await soon();
    }
    await log.settled();
  };
  fill();
  expect(counts()).toEqual([dropped(1)]);
  await finish(0);
  expect(counts()).toEqual([dropped(1), dropped(2)]);
  // One being written as the rest arrived, and 10,000 waiting.
  expect(writes.flatMap(({ events }) => events)).toEqual(range(0, 10_001));
  const before = writes.length;
  fill();
  expect(counts()).toEqual([dropped(1), dropped(2), dropped(1)]);
  await finish(before);
  expect(counts()).toEqual([dropped(1), dropped(2), dropped(1), dropped(2)]);
});
