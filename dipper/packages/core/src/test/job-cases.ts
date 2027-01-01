// What jobs do, on either store (jobs/jobs.test.ts in memory, jobs/jobs.stack.test.ts on Postgres).
import { expect } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import {
  advance,
  cancel,
  claim,
  drain,
  forgetFrom,
  perform,
  Refused,
  start,
  wake,
  type JobAnswer,
  type JobCall,
  type Jobs,
  type JobWork,
  type Want,
} from "../jobs/run.ts";
import type { JobStore } from "../jobs/store.ts";
import { placesFor } from "../sandbox/turns.ts";

export const ANA = { person: "ana", via: "person" } as const;
const SEND = "command:routine.task";
const LEASE_MS = 60_000;

interface Kitchen extends Jobs {
  /** Who is listed in access.yaml now. */
  readonly here: Set<string>;
  readonly pass: (ms: number) => void;
}

export function kitchen(
  store: JobStore,
  run: (input: unknown, call: JobCall) => Promise<JobAnswer>,
  cutOff?: JobWork["cutOff"],
): Kitchen {
  let at = Date.parse("2026-11-18T12:00:00.000Z");
  const here = new Set(["ana"]);
  return {
    ...{ store, here, leaseMs: LEASE_MS, now: () => new Date(at) },
    works: new Map([[SEND, { kind: SEND, run, ...(cutOff && { cutOff }) }]]),
    places: placesFor(1),
    listed: async (person) => Promise.resolve(here.has(person)),
    pass: (ms) => {
      at += ms;
    },
  };
}

const wanted = (more: Partial<Want> = {}): Want => ({ kind: SEND, input: {}, ...more });
const done = async (): Promise<JobAnswer> => Promise.resolve({ result: "ok", outcome: "ran" });
const whatOf = async (k: Jobs, id: string): Promise<string[]> =>
  (await k.store.lines(id)).map(({ what }) => what);
/** A process that stops without saving anything more. */
const gone = async (): Promise<never> => new Promise(() => undefined);

export const JOB_CASES: Readonly<Record<string, (store: JobStore) => Promise<void>>> = {
  "starts one job for one key, however often it is asked": async (store) => {
    let ran = 0;
    const k = kitchen(store, async () => {
      ran += 1;
      return done();
    });
    const want = wanted({ key: "routine:1:9am" });
    const [id, again] = await Promise.all([start(k, ANA, want), start(k, ANA, want)]);
    expect(again).toBe(id);
    await Promise.all([drain(k), drain(k)]);
    await start(k, ANA, want);
    await drain(k);
    expect(ran).toBe(1);
    expect(await store.read(id)).toMatchObject({ status: "done", result: "ok", due: null });
    expect(await whatOf(k, id)).toEqual(["started", "done"]);
    const other = { ...ANA, person: "omar" };
    expect(await rejectionOf(start(k, other, want))).toBeInstanceOf(Refused);
  },

  "gives one job to one of two workers that race for it": async (store) => {
    const k = kitchen(store, done);
    await start(k, ANA, wanted());
    const taken = await Promise.all([claim(k), claim(k), claim(k)]);
    expect(taken.filter((each) => each !== undefined)).toHaveLength(1);
  },

  "runs a job again when its process died before it changed anything": async (store) => {
    let tries = 0;
    const k = kitchen(store, async () => {
      tries += 1;
      return tries === 1 ? gone() : done();
    });
    const id = await start(k, ANA, wanted());
    const first = await claim(k);
    if (first !== undefined) {
      void perform(k, first);
    }
    expect(await claim(k)).toBeUndefined();
    k.pass(LEASE_MS * 2);
    await drain(k);
    expect(await store.read(id)).toMatchObject({ status: "done", attempts: 1 });
    expect(tries).toBe(2);
  },

  "never repeats a change its process died around, and says to check it": async (store) => {
    // Before it was sent, as it was, and after: nobody can tell these apart from outside.
    for (const at of ["before", "after"] as const) {
      let sent = 0;
      const told: string[] = [];
      const k = kitchen(
        store,
        async (_input, { change }) => {
          await change();
          sent += at === "after" ? 1 : 0;
          return gone();
        },
        async (_input, _call, why) => {
          told.push(why);
          return Promise.resolve("told");
        },
      );
      const id = await start(k, ANA, wanted());
      const first = await claim(k);
      if (first !== undefined) {
        void perform(k, first);
      }
      while ((await store.read(id))?.changing !== true) {
        await new Promise((go) => setImmediate(go));
      }
      await new Promise((go) => setImmediate(go));
      k.pass(LEASE_MS * 2);
      await drain(k);
      k.pass(LEASE_MS * 2);
      await drain(k);
      expect(await store.read(id)).toMatchObject({ status: "unknown", result: "told" });
      expect((await store.read(id))?.error).toContain("Check before trying again");
      expect(told).toHaveLength(1);
      expect(sent).toBe(at === "after" ? 1 : 0);
    }
  },

  "ends as unknown when the change itself goes wrong": async (store) => {
    const k = kitchen(store, async (_input, { change }) => {
      await change();
      throw new Error("The connection dropped.");
    });
    const id = await start(k, ANA, wanted());
    await drain(k);
    expect(await store.read(id)).toMatchObject({ status: "unknown", attempts: 0 });
    expect((await store.read(id))?.error).toContain("The connection dropped.");
  },

  "sends nothing once another process has the job": async (store) => {
    const go = Promise.withResolvers<undefined>();
    let sent = 0;
    let runs = 0;
    const k = kitchen(store, async (_input, { change }) => {
      runs += 1;
      if (runs === 1) {
        await go.promise;
      }
      await change();
      sent += 1;
      return done();
    });
    const id = await start(k, ANA, wanted());
    const slow = await claim(k);
    const first = slow && perform(k, slow);
    k.pass(LEASE_MS * 2);
    await drain(k);
    go.resolve(undefined);
    await first;
    expect(sent).toBe(1);
    expect(await store.read(id)).toMatchObject({ status: "done" });
  },

  "tries again what failed having changed nothing, and then gives up": async (store) => {
    let tries = 0;
    const k = kitchen(store, async () => {
      tries += 1;
      return Promise.reject(new Error("Cube is down."));
    });
    const id = await start(k, ANA, wanted());
    for (let i = 0; i < 10; i += 1) {
      await drain(k);
      k.pass(60_000);
    }
    expect(tries).toBe(5);
    expect(await store.read(id)).toMatchObject({ status: "failed", error: "Cube is down." });
  },

  "reads access as it starts, and says why it didn't run": async (store) => {
    let ran = 0;
    const k = kitchen(store, async () => {
      ran += 1;
      return done();
    });
    const id = await start(k, ANA, wanted());
    k.here.delete("ana");
    await drain(k);
    expect(ran).toBe(0);
    const job = await store.read(id);
    expect(job).toMatchObject({ status: "failed" });
    expect(job?.error).toContain("no longer has access");
    k.here.add("ana");
    await drain(k);
    expect(ran).toBe(0);
  },

  "lets go of a job that waits, with what it kept, until it is woken": async (store) => {
    const k = kitchen(store, async (_input, { progress, now }) =>
      progress === null
        ? { again: new Date(now.getTime() + 60_000), progress: { turn: 1 } }
        : done(),
    );
    const id = await start(k, ANA, wanted());
    expect(await advance(k, id)).toMatchObject({
      ...{ status: "queued", progress: { turn: 1 }, holder: null, lease: null },
    });
    expect(await drain(k)).toBe(0);
    expect(await wake(store, id, k.now().toISOString())).toBe(true);
    expect(await advance(k, id)).toMatchObject({ status: "done" });
    expect(await wake(store, id, k.now().toISOString())).toBe(false);
  },

  "never has a slow job hold up a quick one": async (store) => {
    const k = kitchen(store, done);
    const [slow, other, quick] = [
      await start(k, ANA, wanted({ slow: true })),
      await start(k, ANA, wanted({ slow: true })),
      await start(k, ANA, wanted()),
    ];
    const first = await claim(k);
    expect(first?.job.id).toBe(slow);
    expect((await claim(k))?.job.id).toBe(quick);
    expect(await claim(k)).toBeUndefined();
    if (first !== undefined) {
      await perform(k, first);
    }
    expect((await claim(k))?.job.id).toBe(other);
  },

  "stops a job, as unknown once its change is under way": async (store) => {
    const k = kitchen(store, async (input, { change }) => {
      if (input === "change") {
        await change();
      }
      return gone();
    });
    const idle = await start(k, ANA, wanted());
    await cancel(k, ANA, idle);
    await cancel(k, ANA, idle);
    expect(await store.read(idle)).toMatchObject({ status: "cancelled", due: null });
    expect(await whatOf(k, idle)).toEqual(["started", "stopped"]);
    const changing = await start(k, ANA, wanted({ input: "change" }));
    const taken = await claim(k);
    if (taken !== undefined) {
      void perform(k, taken);
    }
    while ((await store.read(changing))?.changing !== true) {
      await new Promise((go) => setImmediate(go));
    }
    await cancel(k, ANA, changing);
    expect(await store.read(changing)).toMatchObject({ status: "unknown" });
  },

  "stops and clears what came from something deleted, and keeps what happened": async (store) => {
    const k = kitchen(store, done);
    const want = wanted({ input: { secret: "words" }, origin: "routine:1" });
    const id = await start(k, ANA, want);
    const kept = await start(k, ANA, { ...want, origin: "routine:2" });
    await forgetFrom(k, ANA, "routine:1");
    expect(await store.read(id)).toMatchObject({ status: "cancelled", input: null });
    expect(await store.read(kept)).toMatchObject({ input: { secret: "words" } });
    expect(await whatOf(k, id)).toEqual(["started", "stopped"]);
    await store.clearContaining("words", [SEND]);
    expect(await store.read(kept)).toMatchObject({ input: null });
  },

  "deletes what ended long ago, and nothing that goes on": async (store) => {
    const k = kitchen(store, done);
    const id = await start(k, ANA, wanted());
    await drain(k);
    const open = await start(k, ANA, wanted());
    expect(await store.forget("2100-01-01T00:00:00.000Z")).toBe(1);
    expect(await store.read(id)).toBeUndefined();
    expect(await store.read(open)).toBeDefined();
  },

  "takes only the work it knows": async (store) => {
    const k = kitchen(store, done);
    const id = await start(k, ANA, { kind: "command:routine.run", input: {} });
    expect(await drain(k)).toBe(0);
    expect(await store.read(id)).toMatchObject({ status: "queued" });
  },
};
