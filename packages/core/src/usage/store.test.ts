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

/** What Postgres says to a connection as it shuts down. */
function shutdown(): Error {
  return Object.assign(new Error("terminating connection due to administrator command"), {
    severity: "FATAL",
    code: "57P01",
  });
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
  const { all, report } = reports();
  const log = usageLog(store, report);
  for (const n of range(0, 6)) {
    log.record(event(n));
  }
  await log.settled();
  expect(written).toEqual([0, 1, 2, 4, 5]);
  expect(all).toEqual([[refusal(), failed(1)]]);
});

it("writes one at a time only when a value is refused, not when Postgres can't write", async () => {
  // Shutting down, out of disk, and a query that took too long.
  const errors = [shutdown(), ...["53100", "57014"].map((code) => ({ severity: "ERROR", code }))];
  for (const each of errors) {
    const error = Object.assign(new Error("Not now"), each);
    const { store, writes } = scriptedStore([undefined, error]);
    const { all, report } = reports();
    const log = usageLog(store, report);
    for (const n of range(0, 6)) {
      log.record(event(n));
    }
    await soon();
    expect(writes).toEqual([[0], range(1, 6)]);
    expect(all).toEqual([[error, failed(5)]]);
  }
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

it("gives up on the rest at the first failed connection once the process closes", async () => {
  const { store, writes } = scriptedStore([undefined, refusal(), unreachable()]);
  const { all, report } = reports();
  const log = usageLog(store, report);
  for (const n of range(0, 1101)) {
    log.record(event(n));
  }
  await log.settled();
  expect(writes).toEqual([[0], range(1, 501), [1]]);
  expect(all).toEqual([[unreachable(), failed(1100)]]);
});

it("doesn't write events again when the write may have worked", async () => {
  // The connection went before Postgres answered, so it may have kept the events.
  const lost = (): Error => new Error("Connection terminated unexpectedly");
  const { store, sizes } = pickyStore([1], lost);
  const { all, report } = reports();
  const log = usageLog(store, report);
  for (const n of range(0, 6)) {
    log.record(event(n));
  }
  await log.settled();
  expect(sizes).toEqual([1, 5]);
  expect(all).toEqual([[lost(), failed(5)]]);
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
