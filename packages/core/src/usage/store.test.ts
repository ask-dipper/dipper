import { expect, it } from "bun:test";
import type { UsageEvent } from "./events.ts";
import { memoryUsage } from "./memory.ts";
import { usageLog, type UsageStore } from "./store.ts";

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

/** Postgres's refusal of a statement, as its driver throws it. */
function refusal(): Error {
  return Object.assign(new Error("invalid byte sequence"), { severity: "ERROR", code: "22021" });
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

/** Lets what a finished write set off run. */
async function soon(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

it("writes an event at once when nothing is being written", () => {
  const { store, writes } = slowStore();
  usageLog(store, () => undefined).record(event(0));
  expect(writes.map(({ events }) => events)).toEqual([[0]]);
});

it("writes the events that arrive during a write together, in order, in the next one", async () => {
  const { store, writes } = slowStore();
  const log = usageLog(store, () => undefined);
  for (const n of range(0, 101)) {
    log.record(event(n));
    await soon();
  }
  expect(writes).toHaveLength(1);
  writes[0]?.done();
  await soon();
  expect(writes.map(({ events }) => events)).toEqual([[0], range(1, 101)]);
});

it("writes at most 500 events in one statement", async () => {
  const { store, written, sizes } = pickyStore([], refusal);
  const log = usageLog(store, () => undefined);
  for (const n of range(0, 1101)) {
    log.record(event(n));
  }
  await log.settled();
  expect(sizes).toEqual([1, 500, 500, 100]);
  expect(written).toEqual(range(0, 1101));
});

it("loses only the event the database refuses, and reports it once", async () => {
  const { store, written } = pickyStore([3], refusal);
  const reported: unknown[] = [];
  const log = usageLog(store, (error) => reported.push(error));
  for (const n of range(0, 6)) {
    log.record(event(n));
  }
  await log.settled();
  expect(written).toEqual([0, 1, 2, 4, 5]);
  expect(reported).toEqual([refusal()]);
});

it("doesn't write events again when the write may have worked", async () => {
  // The connection went before Postgres answered, so it may have kept the events.
  const lost = (): Error => new Error("Connection terminated unexpectedly");
  const { store, sizes } = pickyStore([1], lost);
  const reported: unknown[] = [];
  const log = usageLog(store, (error) => reported.push(error));
  for (const n of range(0, 6)) {
    log.record(event(n));
  }
  await log.settled();
  expect(sizes).toEqual([1, 5]);
  expect(reported).toEqual([lost()]);
  log.record(event(6));
  await log.settled();
  expect(sizes).toEqual([1, 5, 1]);
});

it("settles once everything recorded is written, and at once when nothing is", async () => {
  const { store, writes } = slowStore();
  const log = usageLog(store, () => undefined);
  await log.settled();
  log.record(event(0));
  log.record(event(1));
  let settled = false;
  const settling = log.settled().then(() => (settled = true));
  writes[0]?.done();
  await soon();
  expect(settled).toBe(false);
  writes[1]?.done();
  await settling;
  expect(writes).toHaveLength(2);
});

it("drops the newest events past 10,000 waiting, and reports it once until it catches up", async () => {
  const { store, writes } = slowStore();
  const reported: unknown[] = [];
  const log = usageLog(store, (error) => reported.push(error));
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
  expect(reported).toHaveLength(1);
  await finish(0);
  // One being written as the rest arrived, and 10,000 waiting.
  expect(writes.flatMap(({ events }) => events)).toEqual(range(0, 10_001));
  const before = writes.length;
  fill();
  expect(reported).toHaveLength(2);
  await finish(before);
});

it("never throws from record, whatever the store does", async () => {
  const reported: unknown[] = [];
  const broken: UsageStore = {
    ...memoryUsage(),
    insert: () => {
      throw new Error("No store");
    },
  };
  const log = usageLog(broken, (error) => reported.push(error));
  log.record(event(0));
  await log.settled();
  log.record(event(1));
  await log.settled();
  expect(reported).toEqual([new Error("No store"), new Error("No store")]);
});
