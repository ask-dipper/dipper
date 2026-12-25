// What the kernel must do, over any store. kernel/kernel.test.ts plays it in memory, and
// kernel/kernel.stack.test.ts on Postgres.
import { expect } from "bun:test";
import { setTimeout as pauseFor } from "node:timers/promises";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { newBell } from "../kernel/bell.ts";
import {
  answer,
  askAgain,
  retry,
  settle,
  start,
  stop,
  takeOver,
  told,
  type Want,
} from "../kernel/runs.ts";
import { Act, type Run } from "../kernel/schema.ts";
import { advance, claim, drain, perform, recover } from "../kernel/steps.ts";
import type { WorkStore } from "../kernel/store.ts";
import {
  defineTask,
  Later,
  Refused,
  type Caller,
  type Kernel,
  type Person,
  type Rules,
  type Task,
  type Verdict,
  type Weighed,
  type TaskName,
} from "../kernel/types.ts";
import { startWorker } from "../kernel/worker.ts";
import { taskFor, type TaskWays } from "./kernel-tasks.ts";
import { matching } from "./matching.ts";

const MINUTE = 60_000;
const ANA: Caller = { person: "ana", via: "person" };
const BEN: Caller = { person: "ben", via: "person" };
const OMAR: Caller = { person: "omar", via: "person" };

interface Kitchen extends Kernel {
  readonly pass: (ms: number) => void;
  readonly people: Map<string, Person>;
  /** The company's rules, by task. A test sets them. */
  readonly ruled: Map<string, Rules>;
}

/** A kernel with a clock a test moves, and three people: Omar is the admin. */
function kitchen(store: WorkStore, tasks: readonly Task[]): Kitchen {
  let now = new Date("2026-11-02T14:00:00Z").getTime();
  const people = new Map<string, Person>([
    ["ana", { name: "Ana", admin: false, groups: [] }],
    ["ben", { name: "Ben", admin: false, groups: ["finance"] }],
    ["omar", { name: "Omar", admin: true, groups: ["finance"] }],
  ]);
  const ruled = new Map<string, Rules>();
  return {
    ...{ store, people, ruled, leaseMs: MINUTE, bell: newBell() },
    rules: async (task) => Promise.resolve(ruled.get(task)),
    tasks: new Map(tasks.map((task) => [task.name, task])),
    person: async (id) => Promise.resolve(people.get(id)),
    now: () => new Date(now),
    pass: (ms) => (now += ms),
  };
}

const go = async (k: Kernel, task: TaskName, more: Partial<Want> = {}, by = ANA): Promise<string> =>
  start(k, by, { task, input: {}, ...more });

async function runOf(k: Kernel, id: string): Promise<Run> {
  const run = await k.store.read(id);
  if (run === undefined) {
    throw new Error(`No run ${id}.`);
  }
  return run;
}
const stateOf = async (k: Kernel, id: string) => (await runOf(k, id)).state;
const seenOf = async (k: Kernel, id: string) => (await runOf(k, id)).question?.seen ?? "";
const happened = async (k: Kernel, id: string) => (await k.store.lines(id)).map(({ what }) => what);

async function yes(k: Kernel, id: string, by = ANA): Promise<void> {
  await answer(k, by, id, { yes: true, seen: await seenOf(k, id) });
  await drain(k);
}

const refusal = async (work: Promise<unknown>): Promise<string> =>
  (await rejectionOf(work)).message;

/** Lets every retry a run has left come due. */
async function wear(k: Kitchen): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await drain(k);
    k.pass(MINUTE);
  }
}

/** Something a test holds up until it says so. */
function gate(): { readonly open: () => void; readonly shut: Promise<void> } {
  let open = (): void => undefined;
  const shut = new Promise<void>((resolve) => (open = resolve));
  return {
    open: () => {
      open();
    },
    shut,
  };
}

/** A change that keeps each time it was made. */
const changing = (made: unknown[], ways: TaskWays = {}): Task =>
  taskFor(
    "command:list.add",
    async (input) => Promise.resolve({ result: made.push(input), outcome: "Added." }),
    { changes: true, ...ways },
  );

/** Starts one run, waits for it, and gives back how it ended. */
const parentOf = (task: TaskName, allowed?: string): Task =>
  taskFor("function:parent", async (_input, { runs: [run] }) =>
    Promise.resolve(
      run === undefined || run.state === "waiting"
        ? { wait: { runs: true }, start: [{ step: "a", task, input: {}, allowed }] }
        : { result: [run.state, run.result] },
    ),
  );

const ADD = "command:list.add";

/** A change whose input is what it says about itself. */
const saying = (made: unknown[], ways: TaskWays = {}): Task =>
  changing(made, { act: (input) => Value.Parse(Act, input), ...ways });

const act = (more: Partial<Act> = {}): Act => ({
  ...{ facts: { cost: 100 }, once: null, touches: [], authors: [] },
  ...more,
});

const rule = (weigh: (change: Weighed) => Verdict): Rules => ({ days: 30, weigh });
const GO = { then: "go", because: "It is small." } as const;
const FINANCE = { then: "ask", by: ["finance"], because: "It costs money." } as const;

/** Every case, by what it shows, each for a store of its own. */
export const KERNEL_CASES: Readonly<Record<string, (store: WorkStore) => Promise<void>>> = {
  "makes a step's change unasked only when its task has a setting that allows it": async (
    store,
  ) => {
    for (const [allowed, state] of [
      ["Grant: add", "done"],
      [undefined, "waiting"],
    ] as const) {
      const made: unknown[] = [];
      const k = kitchen(store, [changing(made), parentOf("command:list.add", allowed)]);
      const id = await go(k, "function:parent");
      await drain(k);
      expect(await stateOf(k, `${id}.a`)).toBe(state);
      expect(made).toHaveLength(allowed === undefined ? 0 : 1);
      expect(await runOf(k, `${id}.a`)).toMatchObject({ agreed: allowed ?? null });
    }
  },
  "does a read at once, and a change only after a yes, and logs both": async (store) => {
    const made: unknown[] = [];
    const read = taskFor("command:list.read", async () => Promise.resolve({ result: 3 }));
    const k = kitchen(store, [changing(made), read]);
    const [reading, adding] = [await go(k, "command:list.read"), await go(k, "command:list.add")];
    await drain(k);
    expect(await runOf(k, reading)).toMatchObject({ state: "done", result: 3, due: null });
    expect(await runOf(k, adding)).toMatchObject({ state: "waiting", due: null, holder: null });
    expect(made).toEqual([]);
    await yes(k, adding);
    expect(made).toEqual([{}]);
    expect(await k.store.lines(adding)).toMatchObject([
      { what: "started", by: "ana", via: "person" },
      { what: "asked", by: null, shown: "Do command:list.add" },
      { what: "agreed", by: "ana", shown: "Do command:list.add" },
      { what: "began", because: "ana" },
      { what: "done", outcome: "Added." },
    ]);
  },

  "takes an answer only from the person asked, never an agent, and only once": async (store) => {
    const made: unknown[] = [];
    const k = kitchen(store, [changing(made)]);
    const id = await go(k, "command:list.add");
    await drain(k);
    const seen = await seenOf(k, id);
    for (const [by, reply, why] of [
      [BEN, seen, /no such run/],
      [OMAR, seen, /no such run/],
      [{ person: "ana", via: "agent" }, seen, /Only a person/],
      [{ person: "ana", via: "clock" }, seen, /Only a person/],
      [ANA, "other", /changed, since you looked/],
    ] as const) {
      expect(await refusal(answer(k, by, id, { yes: true, seen: reply }))).toMatch(why);
    }
    const twice = [
      answer(k, ANA, id, { yes: true, seen }),
      answer(k, ANA, id, { yes: true, seen }),
    ];
    const settled = await Promise.allSettled(twice);
    expect(settled.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
    await drain(k);
    expect(made).toHaveLength(1);
  },

  "stops at a no, and keeps who said it and why": async (store) => {
    const made: unknown[] = [];
    const k = kitchen(store, [changing(made)]);
    const id = await go(k, "command:list.add");
    await drain(k);
    const seen = await seenOf(k, id);
    await answer(k, ANA, id, { yes: false, seen, note: "Not this week." });
    expect(await refusal(answer(k, ANA, id, { yes: true, seen }))).toMatch(/was answered/);
    await drain(k);
    expect([made, await stateOf(k, id)]).toEqual([[], "stopped"]);
    expect((await k.store.lines(id)).at(-1)).toMatchObject({
      ...{ what: "declined", by: "ana", because: "Not this week." },
    });
  },

  "asks again when what it would change is different by the time of the yes": async (store) => {
    const made: unknown[] = [];
    let target = "one";
    const k = kitchen(store, [changing(made, { target: () => target })]);
    const id = await go(k, "command:list.add");
    await drain(k);
    target = "two";
    await yes(k, id);
    expect([made, await stateOf(k, id)]).toEqual([[], "waiting"]);
    await yes(k, id);
    expect(made).toHaveLength(1);
    expect(await happened(k, id)).toEqual([
      "started",
      "asked",
      "agreed",
      "asked",
      "agreed",
      "began",
      "done",
    ]);
  },

  "asks whoever it would run as, for someone else's request, even to read": async (store) => {
    let reads = 0;
    const read = taskFor("command:list.read", async () => Promise.resolve({ result: ++reads }));
    const k = kitchen(store, [read]);
    const mode = { as: "ben", allowed: "auto" };
    expect(await refusal(go(k, "command:list.read", mode))).toMatch(/Only the person it runs as/);
    const id = await go(k, "command:list.read", { as: "ben" });
    await drain(k);
    expect([reads, await stateOf(k, id)]).toEqual([0, "waiting"]);
    expect(await refusal(yes(k, id))).toMatch(/no such run/);
    await yes(k, id, BEN);
    expect(await runOf(k, id)).toMatchObject({ state: "done", person: "ben", askedBy: "ana" });
  },

  "goes ahead unasked where a setting allows it, and says which in its log": async (store) => {
    const made: unknown[] = [];
    const k = kitchen(store, [changing(made)]);
    const id = await go(k, "command:list.add", { allowed: "Approve all" });
    await drain(k);
    expect(made).toHaveLength(1);
    expect((await k.store.lines(id))[1]).toMatchObject({ what: "began", because: "Approve all" });
  },

  "asks at once what its person was shown already, and shows it again when that changed": async (
    store,
  ) => {
    const made: unknown[] = [];
    let target = "one";
    const k = kitchen(store, [changing(made, { target: () => target })]);
    const shown = { words: "Add one", target: "one" };
    // Postgres gives the keys of an object back in its own order.
    const input = { long: 1, a: 2 };
    const id = await go(k, "command:list.add", { as: "ben", shown, origin: "thread", input });
    expect(await runOf(k, id)).toMatchObject({ state: "waiting", question: shown });
    const old = await seenOf(k, id);
    target = "two";
    await askAgain(k, id, { words: "Add two", target });
    expect(await refusal(answer(k, BEN, id, { yes: true, seen: old }))).toMatch(/it changed/);
    await answer(k, BEN, id, { yes: true, seen: await seenOf(k, id), note: "For Pat." });
    expect(await advance(k, id)).toMatchObject({ state: "done" });
    expect((await k.store.lines(id)).flatMap(({ shown: words }) => words ?? [])).toEqual([
      ...["Add one", "Add two", "Add two"],
    ]);

    await k.store.clear("thread");
    expect((await k.store.from("thread")).map((run) => [run.id, run.input])).toEqual([[id, null]]);
    const lines = await k.store.lines(id);
    expect(lines.every((line) => line.shown === null && line.target === null)).toBe(true);
    expect(lines.map(({ by }) => by)).toContain("ben");
    // A person's note goes with the words. Who let it go ahead stays.
    expect(lines.flatMap(({ because }) => because ?? [])).toEqual(["ben"]);
  },

  "starts one run for one key, and none under a key that other work has": async (store) => {
    const k = kitchen(store, [changing([])]);
    const [one, two] = await Promise.all(
      [1, 2].map(async () => go(k, "command:list.add", { key: "monday" })),
    );
    expect([one, two]).toEqual(["r_monday", "r_monday"]);
    expect(await happened(k, "r_monday")).toEqual(["started"]);
    expect(await refusal(go(k, "command:list.add", { key: "monday" }, BEN))).toMatch(/that key/);
  },

  "waits when its person loses access, and an admin who may do it takes it over": async (store) => {
    const made: unknown[] = [];
    const may = new Set(["ana", "omar"]);
    const barred = (person: string) => (may.has(person) ? undefined : `${person} can't add.`);
    const k = kitchen(store, [changing(made, { barred })]);
    expect(await refusal(go(k, "command:list.add", {}, BEN))).toMatch("ben can't add.");
    const id = await go(k, "command:list.add");
    await drain(k);
    const seen = await seenOf(k, id);
    may.delete("ana");
    expect(await refusal(answer(k, ANA, id, { yes: true, seen }))).toMatch("ana can't add.");
    may.add("ana");
    await answer(k, ANA, id, { yes: true, seen });
    may.delete("ana");
    await wear(k);
    expect([made, await runOf(k, id)]).toMatchObject([
      [],
      { state: "waiting", stuck: true, error: "ana can't add." },
    ]);

    expect(await refusal(takeOver(k, BEN, id))).toMatch(/no such run/);
    expect(await refusal(takeOver(k, { ...OMAR, via: "agent" }, id))).toMatch(/Only a person/);
    may.delete("omar");
    expect(await refusal(takeOver(k, OMAR, id))).toMatch("omar can't add.");
    may.add("omar");
    await takeOver(k, OMAR, id);
    await drain(k);
    // Ana's yes was hers, so Omar is asked.
    expect(made).toEqual([]);
    await yes(k, id, OMAR);
    expect([made, await runOf(k, id)]).toMatchObject([[{}], { state: "done", person: "omar" }]);
    expect(await happened(k, id)).toContain("taken_over");
  },

  "lists work that needs someone until it no longer does, and once until an admin was told": async (
    store,
  ) => {
    const may = new Set(["ana"]);
    const barred = (person: string) => (may.has(person) ? undefined : `${person} can't add.`);
    const k = kitchen(store, [changing([], { barred })]);
    const fine = await go(k, "command:list.add");
    const id = await go(k, "command:list.add");
    await drain(k);
    await answer(k, ANA, id, { yes: true, seen: await seenOf(k, id) });
    may.delete("ana");
    await wear(k);
    const ids = async (which?: Parameters<WorkStore["needing"]>[0]) =>
      (await store.needing(which)).map((run) => run.id);
    expect(fine).not.toBe(id);
    expect(await Promise.all([ids(), ids({ of: "ana" }), ids({ of: "ben" })])).toMatchObject([
      [id],
      [id],
      [],
    ]);
    expect(await ids({ untold: true })).toEqual([id]);
    await told(k, id);
    expect(await Promise.all([ids(), ids({ untold: true })])).toEqual([[id], []]);
    await stop(k, OMAR, id);
    expect(await ids()).toEqual([]);
  },

  "is taken over only with all it is part of, so an admin never finishes what isn't theirs": async (
    store,
  ) => {
    const may = new Set(["ana", "omar"]);
    const own = taskFor(
      "command:her.own",
      async (_input, { runs }) => {
        const add = { step: "add", task: "command:list.add", input: {} } as const;
        return Promise.resolve(
          runs[0]?.state === "done" ? { result: 1 } : { wait: { runs: true }, start: [add] },
        );
      },
      { barred: (person) => (person === "ana" ? undefined : "This is only ever Ana's.") },
    );
    const add = changing([], { barred: (person) => (may.has(person) ? undefined : "No access.") });
    const k = kitchen(store, [own, add]);
    const top = await go(k, "command:her.own");
    await drain(k);
    const [child] = await store.children(top);
    const id = child?.id ?? "";
    await answer(k, ANA, id, { yes: true, seen: await seenOf(k, id) });
    may.delete("ana");
    await wear(k);
    expect((await runOf(k, id)).stuck).toBe(true);
    expect(await refusal(takeOver(k, OMAR, id))).toMatch("only ever Ana's");
    const others = { ...k, tasks: new Map([[add.name, add]]) };
    expect(await refusal(takeOver(others, OMAR, id))).toMatch(/only as its own person/);
    expect((await runOf(k, id)).person).toBe("ana");
  },

  "carries on partway through under whoever took it over, without starting again": async (
    store,
  ) => {
    const steps: string[] = [];
    const pauses = taskFor(
      "command:ads.pause",
      async (_input, { memo, person, now }) => {
        steps.push(`${memo === null ? "paused" : "put back"} by ${person}`);
        const until = new Date(now.getTime() + MINUTE);
        return Promise.resolve(memo === null ? { wait: { until }, memo: "paused" } : { result: 1 });
      },
      { changes: true },
    );
    const k = kitchen(store, [pauses]);
    const id = await go(k, "command:ads.pause");
    await drain(k);
    await yes(k, id);
    k.people.delete("ana");
    k.pass(MINUTE);
    await drain(k);
    expect(await runOf(k, id)).toMatchObject({ stuck: true, error: "ana is no longer here." });
    await takeOver(k, OMAR, id);
    await drain(k);
    expect(steps).toEqual(["paused by ana", "put back by omar"]);
  },

  "looks again before the next try of a change that did nothing, whoever has it by then": async (
    store,
  ) => {
    const made: string[] = [];
    let target = "ten";
    let busy = true;
    const put = taskFor(
      "command:put",
      async (_input, { person }) => {
        if (busy) {
          return Promise.reject(new Later("Slow down.", MINUTE));
        }
        return Promise.resolve({ result: made.push(`${target} by ${person}`) });
      },
      { changes: true, target: () => target },
    );
    const k = kitchen(store, [put]);
    const started = [1, 2, 3].map(async () => go(k, "command:put"));
    const [same = "", moved = "", left = ""] = await Promise.all(started);
    await drain(k);
    for (const id of [same, moved, left]) {
      await yes(k, id);
    }
    busy = false;
    k.pass(MINUTE);
    // A yes still counts for the same target, so nobody is asked twice about that.
    expect(await advance(k, same)).toMatchObject({ state: "done" });
    target = "ninety";
    expect(await advance(k, moved)).toMatchObject({ state: "waiting", yes: null });
    k.people.delete("ana");
    expect(await advance(k, left)).toMatchObject({ stuck: true });
    await takeOver(k, OMAR, left);
    expect(await advance(k, left)).toMatchObject({ state: "waiting", stuck: false });
    expect(made).toEqual(["ten by ana"]);
    await yes(k, left, OMAR);
    expect(made).toEqual(["ten by ana", "ninety by omar"]);
  },

  "tries work that did nothing five times, waiting as long as it is told to": async (store) => {
    let tries = 0;
    const busy = taskFor(
      "command:busy",
      async () => {
        tries += 1;
        return Promise.reject(new Later("Slow down.", MINUTE));
      },
      { changes: true },
    );
    const k = kitchen(store, [busy]);
    const id = await go(k, "command:busy", { allowed: "test" });
    await drain(k);
    expect(tries).toBe(1);
    await wear(k);
    expect([tries, await runOf(k, id)]).toMatchObject([
      5,
      { state: "failed", error: "Slow down." },
    ]);
  },

  "never repeats a change that failed partway, unless it is safe to": async (store) => {
    let tries = 0;
    const half = async (): Promise<never> => {
      tries += 1;
      return Promise.reject(new Error("The line dropped."));
    };
    const k = kitchen(store, [
      taskFor("command:send", half, { changes: true }),
      taskFor("command:put", half, { changes: true, safeAgain: true }),
    ]);
    const send = await go(k, "command:send", { allowed: "test" });
    await wear(k);
    expect([tries, await stateOf(k, send)]).toEqual([1, "unknown"]);
    const put = await go(k, "command:put", { allowed: "test" });
    await wear(k);
    expect([tries, await stateOf(k, put)]).toEqual([6, "unknown"]);
  },

  "lets a person settle or repeat an unknown change, asks again, and forgets nothing": async (
    store,
  ) => {
    let fails = true;
    const send = taskFor(
      "command:send",
      async () => (fails ? Promise.reject(new Error("Lost.")) : Promise.resolve({ result: 1 })),
      { changes: true },
    );
    const k = kitchen(store, [send]);
    const [one, two] = [await go(k, "command:send"), await go(k, "command:send")];
    await drain(k);
    await yes(k, one);
    await yes(k, two);
    expect(await refusal(settle(k, { ...ANA, via: "agent" }, one, { happened: true }))).toMatch(
      /Only a person/,
    );
    expect(await refusal(settle(k, BEN, one, { happened: true }))).toMatch(/no such run/);
    await settle(k, ANA, one, { happened: true, note: "The email is there." });
    expect(await stateOf(k, one)).toBe("done");
    expect(await refusal(settle(k, ANA, one, { happened: false }))).toMatch(/already known/);

    expect(await refusal(retry(k, { ...ANA, via: "agent" }, two))).toMatch(/Only a person/);
    fails = false;
    await retry(k, ANA, two);
    await drain(k);
    expect(await stateOf(k, two)).toBe("waiting");
    await yes(k, two);
    const lines = await k.store.lines(two);
    expect(lines.map(({ what }) => what).join(" ")).toBe(
      "started asked agreed began unknown retried asked agreed began done",
    );
    expect(lines[4]?.error).toMatch(/^Lost\. The change may or may not have happened/);
    expect(lines[5]).toMatchObject({ by: "ana", error: matching(/^Lost\./) });
  },

  "does a read again when its process went quiet, never a change, and drops a late answer": async (
    store,
  ) => {
    const late = gate();
    let reads = 0;
    const slow = taskFor("command:slow", async () => {
      const mine = ++reads;
      await (mine === 1 ? late.shut : undefined);
      return { result: `try ${String(mine)}` };
    });
    const send = taskFor("command:send", async () => new Promise(() => undefined), {
      changes: true,
    });
    const k = kitchen(store, [slow, send]);
    const reading = await go(k, "command:slow");
    const first = await claim(k);
    const working = first === undefined ? undefined : perform(k, first);
    const sending = await go(k, "command:send", { allowed: "test" });
    const second = await claim(k);
    void (second === undefined ? undefined : perform(k, second));
    while (reads === 0 || !(await runOf(k, sending)).began) {
      await Bun.sleep(5);
    }
    k.pass(2 * MINUTE);
    await wear(k);
    expect(await runOf(k, reading)).toMatchObject({ state: "done", result: "try 2" });
    expect(await runOf(k, sending)).toMatchObject({
      ...{ state: "unknown", error: matching(/stopped partway/) },
    });
    late.open();
    await working;
    expect(await runOf(k, reading)).toMatchObject({ result: "try 2" });
  },

  "never repeats a change that began while its process was being given up on": async (store) => {
    const [looking, sending] = [gate(), gate()];
    let looks = 0;
    let sent = 0;
    const send = taskFor(
      "command:send",
      async () => {
        sent += 1;
        await sending.shut;
        return { result: 1 };
      },
      { changes: true },
    );
    const slow: Task = {
      ...send,
      look: async (input, person) => {
        looks += 1;
        await (looks === 2 ? looking.shut : undefined);
        return send.look(input, person);
      },
    };
    const k = kitchen(store, [slow]);
    const id = await go(k, "command:send");
    await drain(k);
    await answer(k, ANA, id, { yes: true, seen: await seenOf(k, id) });
    const run = await claim(k);
    const working = run === undefined ? undefined : perform(k, run);
    while (looks < 2) {
      await Bun.sleep(5);
    }
    // A laptop slept through its claim. As it wakes, another look finds the claim run out, and the
    // change begins just before that look saves what it makes of it.
    k.pass(2 * MINUTE);
    const change: WorkStore["change"] = async (ids, work) => {
      looking.open();
      while (sent === 0) {
        await Bun.sleep(5);
      }
      return store.change(ids, work);
    };
    await recover({ ...k, store: { ...store, change } });
    sending.open();
    await working;
    await wear(k);
    expect([sent, await stateOf(k, id)]).toEqual([1, "unknown"]);
  },

  "leaves work with a process that was quiet and is back": async (store) => {
    const hold = gate();
    const slow = taskFor("command:slow", async () => {
      await hold.shut;
      return { result: 1 };
    });
    const k = kitchen(store, [slow]);
    const id = await go(k, "command:slow");
    const run = await claim(k);
    const working = run === undefined ? undefined : perform(k, run);
    k.pass(2 * MINUTE);
    const change: WorkStore["change"] = async (ids, work) => {
      const lease = new Date(k.now().getTime() + MINUTE).toISOString();
      await store.renew(id, run?.holder ?? "", lease);
      return store.change(ids, work);
    };
    await recover({ ...k, store: { ...store, change } });
    expect(await stateOf(k, id)).toBe("running");
    hold.open();
    await working;
    expect(await stateOf(k, id)).toBe("done");
  },

  "leaves alone work this process can't do, whether it is due or was cut off": async (store) => {
    const all = kitchen(store, [
      changing([]),
      taskFor("skill:ask", async () => new Promise(() => undefined)),
    ]);
    const [asking, due] = [await go(all, "skill:ask"), await go(all, "skill:ask")];
    expect((await claim(all))?.id).toBe(asking);
    const cli: Kernel = { ...all, tasks: new Map([...all.tasks].slice(0, 1)) };
    all.pass(10 * MINUTE);
    expect(await drain(cli)).toBe(0);
    expect([await stateOf(all, asking), await stateOf(all, due)]).toEqual(["running", "ready"]);
  },

  "refuses input and output of the wrong shape": async (store) => {
    const liar = taskFor("command:liar", async () => Promise.resolve({ result: "text" }), {
      output: Type.Number(),
    });
    const fussy = defineTask({
      ...{
        name: "command:fussy",
        input: Type.Object({ n: Type.Number() }),
        output: Type.Unknown(),
      },
      changes: () => false,
      barred: async () => Promise.resolve(undefined),
      look: async () => Promise.resolve({ words: "", target: "" }),
      run: async ({ n }) => Promise.resolve({ result: n }),
    });
    const k = kitchen(store, [liar, fussy]);
    expect(await refusal(go(k, "command:fussy", { input: { n: "1" } }))).toMatch(/what .* takes/);
    const id = await go(k, "command:liar");
    await wear(k);
    expect((await runOf(k, id)).error).toMatch(/output is the wrong shape/);
  },

  "wakes the run that started one when it ends, however it ends": async (store) => {
    const made: unknown[] = [];
    const k = kitchen(store, [parentOf("command:list.add"), changing(made)]);
    const [one, two] = [await go(k, "function:parent"), await go(k, "function:parent")];
    await drain(k);
    await yes(k, `${one}.a`);
    await answer(k, ANA, `${two}.a`, { yes: false, seen: await seenOf(k, `${two}.a`) });
    await drain(k);
    expect((await runOf(k, one)).result).toEqual(["done", 1]);
    expect((await runOf(k, two)).result).toEqual(["stopped", null]);
  },

  "wakes the run that started one when it asks, and shows it the question": async (store) => {
    const made: unknown[] = [];
    const shown: unknown[] = [];
    const add = [{ step: "a", task: "command:list.add", input: {} }] as const;
    const parent = taskFor("function:parent", async (_input, { runs: [run] }) => {
      shown.push(run?.asks?.words ?? run?.state);
      return Promise.resolve(
        run?.state === "done" ? { result: 1 } : { wait: { runs: true }, start: add },
      );
    });
    const k = kitchen(store, [parent, changing(made)]);
    const id = await go(k, "function:parent");
    await drain(k);
    const { question } = await runOf(k, `${id}.a`);
    expect(shown).toEqual([undefined, question?.words]);
    await yes(k, `${id}.a`);
    expect(shown).toEqual([undefined, question?.words, "done"]);
    expect(await stateOf(k, id)).toBe("done");
  },

  "looks again when one of its runs ended while it was busy": async (store) => {
    const busy = gate();
    let turns = 0;
    const parent = taskFor("function:parent", async (_input, { now, runs }) => {
      turns += 1;
      if (turns === 1) {
        const quickly = [{ step: "a", task: "command:quick", input: {} }] as const;
        return { wait: { runs: true, until: now }, start: quickly };
      }
      await busy.shut;
      return turns > 2 ? { result: runs.map(({ state }) => state) } : { wait: { runs: true } };
    });
    const quick = taskFor("command:quick", async () => Promise.resolve({ result: 1 }));
    const k = kitchen(store, [parent, quick]);
    const id = await go(k, "function:parent");
    const steps: Promise<void>[] = [];
    const next = async (): Promise<void> => {
      const run = await claim(k);
      steps.push(run === undefined ? Promise.resolve() : perform(k, run));
    };
    await next();
    await steps[0];
    await next();
    await next();
    // Both are due at once, and either may be first. The one that isn't held up ends.
    await Promise.race(steps.slice(1));
    busy.open();
    await Promise.all(steps);
    await drain(k);
    expect((await runOf(k, id)).result).toEqual(["done"]);
  },

  "stops a run and all it started, and says when a change was under way": async (store) => {
    const hold = gate();
    const slow = taskFor(
      "command:slow",
      async () => {
        await hold.shut;
        return { result: 1 };
      },
      { changes: true },
    );
    const k = kitchen(store, [parentOf("command:slow"), slow]);
    const [waits, runs] = [await go(k, "function:parent"), await go(k, "function:parent")];
    await drain(k);
    const child = `${runs}.a`;
    await answer(k, ANA, child, { yes: true, seen: await seenOf(k, child) });
    const run = await claim(k);
    const working = run === undefined ? undefined : perform(k, run);
    while (!(await runOf(k, child)).began) {
      await Bun.sleep(5);
    }
    expect(await refusal(stop(k, BEN, runs))).toMatch(/no such run/);
    await stop(k, ANA, runs);
    await stop(k, OMAR, waits);
    hold.open();
    await working;
    await drain(k);
    const states = [runs, child, waits, `${waits}.a`].map(async (id) => stateOf(k, id));
    expect(await Promise.all(states)).toEqual(["stopped", "unknown", "stopped", "stopped"]);
  },

  "carries on from what failed, and keeps what was done": async (store) => {
    let fails = true;
    const shaky = taskFor("command:shaky", async () =>
      fails ? Promise.reject(new Refused("No.")) : Promise.resolve({ result: "ok" }),
    );
    const parent = taskFor("function:parent", async (_input, { runs: [run] }) => {
      if (run?.state === "failed") {
        return Promise.reject(new Refused("Its step failed."));
      }
      return Promise.resolve(
        run?.state === "done"
          ? { result: run.result }
          : { wait: { runs: true }, start: [{ step: "a", task: "command:shaky", input: {} }] },
      );
    });
    const k = kitchen(store, [parent, shaky]);
    const id = await go(k, "function:parent");
    await drain(k);
    expect(await stateOf(k, id)).toBe("failed");
    fails = false;
    await retry(k, ANA, `${id}.a`);
    await drain(k);
    expect(await runOf(k, id)).toMatchObject({ state: "done", result: "ok", error: null });
    expect(await refusal(retry(k, ANA, id))).toMatch(/Nothing here/);
  },

  "survives odd text, and forgets old runs but not their log": async (store) => {
    const odd = { note: "a\u0000b \\u0000 'quote' " };
    const echo = taskFor("command:echo", async (input) => Promise.resolve({ result: input }));
    const k = kitchen(store, [echo, changing([])]);
    const id = await go(k, "command:echo", { input: odd });
    const open_ = await go(k, "command:list.add");
    await drain(k);
    expect((await runOf(k, id)).result).toMatchObject({ note: matching(/b \\u0000 'quote' $/) });
    // Text that was cut to a length can end in half an emoji.
    const cut = await go(k, "command:echo", {
      input: { note: "Sales are up \u{1F389}".slice(0, -1) },
    });
    await drain(k);
    expect(await runOf(k, cut)).toMatchObject({
      ...{ state: "done", result: { note: matching(/^Sales are up ./) } },
    });
    k.pass(MINUTE);
    expect(await k.store.forget(k.now().toISOString())).toBe(2);
    expect(await k.store.read(id)).toBeUndefined();
    expect(await happened(k, id)).toEqual(["started", "done"]);
    expect(await stateOf(k, open_)).toBe("waiting");
  },

  "does a yes at once on a server, beside slow work, and stops without waiting for it": async (
    store,
  ) => {
    const hold = gate();
    const slow = taskFor("command:slow", async () => {
      await hold.shut;
      return { result: 1 };
    });
    const made: unknown[] = [];
    const k = kitchen(store, [slow, changing(made)]);
    const errors: unknown[] = [];
    const worker = startWorker(k, {
      ...{ everyMs: 60_000, report: (error) => errors.push(error) },
    });
    await go(k, "command:slow");
    const id = await go(k, "command:list.add");
    while ((await runOf(k, id)).question === null) {
      await Bun.sleep(5);
    }
    await answer(k, ANA, id, { yes: true, seen: await seenOf(k, id) });
    while ((await stateOf(k, id)) !== "done") {
      await Bun.sleep(5);
    }
    await worker.stop(20);
    await go(k, "command:list.add", { allowed: "test" });
    await Bun.sleep(30);
    expect([made.length, errors]).toEqual([1, []]);
    hold.open();
  },
  "lets a rule say go, never, or that its own person is asked whatever a setting allows": async (
    store,
  ) => {
    for (const [verdict, state] of [
      [GO, "done"],
      [{ then: "never", because: "Nobody may." }, "failed"],
      [{ then: "ask", by: null, because: "Always ask." }, "waiting"],
    ] as const) {
      const made: unknown[] = [];
      const k = kitchen(store, [saying(made)]);
      k.ruled.set(
        ADD,
        rule(() => verdict),
      );
      const id = await go(k, ADD, { input: act(), allowed: "Auto mode" });
      await drain(k);
      const { error, question } = await runOf(k, id);
      expect([await stateOf(k, id), made.length]).toEqual([state, state === "done" ? 1 : 0]);
      expect(state === "failed" ? error : (question?.because ?? "It is small.")).toBe(
        verdict.because,
      );
    }
  },
  "needs someone else's yes where a rule says so, and nobody agrees to their own work": async (
    store,
  ) => {
    const made: unknown[] = [];
    const k = kitchen(store, [saying(made)]);
    k.ruled.set(
      ADD,
      rule(() => FINANCE),
    );
    k.people.set("ana", { name: "Ana", admin: true, groups: ["finance"] });
    const id = await go(k, ADD, { input: act({ authors: ["ben"] }) });
    await drain(k);
    expect((await runOf(k, id)).question).toMatchObject({
      by: ["finance"],
      because: "It costs money.",
    });
    const seen = await seenOf(k, id);
    // Ana asked for it, and Ben wrote it.
    for (const by of [ANA, BEN]) {
      expect(await refusal(answer(k, by, id, { yes: true, seen }))).toBe(
        "You can see no such run.",
      );
    }
    const agent = { ...OMAR, via: "agent" } as const;
    expect(await refusal(answer(k, agent, id, { yes: true, seen }))).toBe(
      "Only a person can answer.",
    );
    await yes(k, id, OMAR);
    expect(made).toHaveLength(1);
    expect(await runOf(k, id)).toMatchObject({ state: "done", person: "ana", agreed: "omar" });
  },
  "looks at the rules and at who agreed again just before the change": async (store) => {
    const made: unknown[] = [];
    const k = kitchen(store, [saying(made)]);
    k.ruled.set(
      ADD,
      rule(() => FINANCE),
    );
    const id = await go(k, ADD, { input: act() });
    await drain(k);
    await answer(k, BEN, id, { yes: true, seen: await seenOf(k, id) });
    k.people.set("ben", { name: "Ben", admin: false, groups: [] });
    await drain(k);
    expect([await stateOf(k, id), made.length]).toEqual(["waiting", 0]);
    await answer(k, OMAR, id, { yes: true, seen: await seenOf(k, id) });
    k.ruled.set(
      ADD,
      rule(() => ({ then: "never", because: "Not any more." })),
    );
    await drain(k);
    expect(await runOf(k, id)).toMatchObject({ state: "failed", error: "Not any more." });
    expect(made).toHaveLength(0);
  },
  "adds up what changes come to over time, and forgets one that did nothing": async (store) => {
    const made: unknown[] = [];
    let refuse = false;
    const task = taskFor(
      ADD,
      async (input) => {
        if (refuse) {
          throw new Refused("Not now.");
        }
        return Promise.resolve({ result: made.push(input) });
      },
      { changes: true, act: (input) => Value.Parse(Act, input) },
    );
    const k = kitchen(store, [task]);
    k.ruled.set(ADD, {
      days: 7,
      weigh: ({ total }) => (total("cost", 7, "shop") <= 250 ? GO : FINANCE),
    });
    const add = async (shop: string): Promise<string> => {
      const id = await go(k, ADD, { input: act({ facts: { cost: 100, shop } }) });
      await drain(k);
      return stateOf(k, id);
    };
    refuse = true;
    expect(await add("a")).toBe("failed");
    refuse = false;
    expect([await add("a"), await add("a"), await add("a")]).toEqual(["done", "done", "waiting"]);
    expect(await add("b")).toBe("done");
    k.pass(8 * 24 * 60 * MINUTE);
    expect(await add("a")).toBe("done");
  },
  "never lets two changes at the same moment both fit under one limit": async (store) => {
    const made: unknown[] = [];
    const k = kitchen(store, [saying(made)]);
    k.ruled.set(ADD, {
      days: 7,
      weigh: ({ total }) => (total("cost", 7) <= 250 ? GO : FINANCE),
    });
    const ids = await Promise.all([1, 2, 3, 4].map(async () => go(k, ADD, { input: act() })));
    const runs = await Promise.all(ids.map(async (id) => claim(k, id)));
    await Promise.all(runs.map(async (run) => run && perform(k, run)));
    const states = await Promise.all(ids.map(async (id) => stateOf(k, id)));
    expect(states.toSorted()).toEqual(["done", "done", "waiting", "waiting"]);
  },
  "does what may happen once only once, ever, even when nobody knows if it did": async (store) => {
    const made: unknown[] = [];
    let cut = true;
    const task = taskFor(
      ADD,
      async (input) => {
        made.push(input);
        return cut
          ? Promise.reject(new Error("The line dropped."))
          : Promise.resolve({ result: 1 });
      },
      { changes: true, act: (input) => Value.Parse(Act, input) },
    );
    const k = kitchen(store, [task]);
    const add = async (): Promise<string> => {
      const id = await go(k, ADD, { input: act({ once: "Order 7" }) });
      await drain(k);
      await yes(k, id);
      return id;
    };
    const first = await add();
    expect(await stateOf(k, first)).toBe("unknown");
    cut = false;
    const again = await go(k, ADD, { input: act({ once: "Order 7" }) });
    await drain(k);
    expect((await runOf(k, again)).error).toBe("Order 7 was already done, or may have been.");
    // It didn't happen after all, so another may.
    await settle(k, ANA, first, { happened: false });
    const third = await add();
    expect([await stateOf(k, third), made.length]).toEqual(["done", 2]);
    // The row stays however old it is, since that is what stops a repeat.
    k.pass(500 * 24 * 60 * MINUTE);
    await store.forget(k.now().toISOString());
    expect(await store.read(third)).toMatchObject({ state: "done" });
    expect(await store.read(again)).toBeUndefined();
  },
  "makes one change to a thing at a time": async (store) => {
    const { open, shut } = gate();
    const order: string[] = [];
    const task = taskFor(
      ADD,
      async (_input, { id }) => {
        order.push(id);
        await (order.length === 1 ? shut : undefined);
        return { result: null };
      },
      { changes: true, act: (input) => Value.Parse(Act, input) },
    );
    const k = kitchen(store, [task]);
    const add = async (key: string, touches: string[]): Promise<string> =>
      go(k, ADD, { key, input: act({ touches }), allowed: "A test" });
    const [first, second, other] = [
      await add("1", ["mug"]),
      await add("2", ["mug", "cup"]),
      await add("3", ["hat"]),
    ];
    const run = await claim(k, first);
    const work = run && perform(k, run);
    while (order.length === 0) {
      await pauseFor(5);
    }
    await drain(k);
    expect(order).toEqual([first, other]);
    expect(await runOf(k, second)).toMatchObject({ state: "ready", tries: 0, error: null });
    open();
    await work;
    k.pass(MINUTE);
    await drain(k);
    expect(order).toEqual([first, other, second]);
  },
};
