// The run that shows what a routine's function would change, before its owner says yes (concept/
// routines.md#a-routine-without-ai): it has the routine's limits and places, and runs once.
import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import Type from "typebox";
import { changesShown } from "../commands/approvals.ts";
import type { Context } from "../command.ts";
import { startWorker, type Worker } from "../kernel/worker.ts";
import { everyCommand, runCommand } from "../registry.ts";
import { routineSlots } from "../sandbox/turns.ts";
import { memoryStores } from "../stores.ts";
import { openWork } from "../tasks/open.ts";
import { adsApis, CHAT, containing, PAUSE, pauseAd, said, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";
import { plainTasks } from "./plain.ts";
import { RoutineView } from "./schema.ts";

const MINUTE = 60_000;
const SOURCE = PAUSE.replace("run()", "run(a: int = 0)");
const NAME = "workspace.pause";
const read = { connection: "ads", method: "GET", path: "/ads" } as const;
const origin = { conversation: "c1" };
const CLI = { name: "cli", via: "signin", scope: "write" } as const;

let apis: Awaited<ReturnType<typeof adsApis>>;
let stores: ReturnType<typeof memoryStores>;
let code: string;
/** How often the function's code ran. */
let ran: number;
let at: number;
const workers: Worker[] = [];

beforeEach(async () => {
  apis = await adsApis();
  stores = memoryStores((error) => {
    throw error;
  });
  at = new Date("2026-11-18T13:30:00.000Z").getTime();
  await apis.publish("pause", SOURCE);
  ({ code } = await apis.shown());
  ran = 0;
  plays(async () => Promise.resolve());
});

afterEach(async () => {
  jest.useRealTimers();
  await Promise.all(workers.splice(0).map(async (worker) => worker.stop(20)));
});

/** Has the function read, wait for this, and then ask for one change. */
function plays(wait: () => Promise<unknown>): void {
  apis.world.play = async (ask) => {
    ran += 1;
    await ask(read);
    await wait();
    await ask(pauseAd(1));
  };
}

const more = (surface: Context["surface"] = CHAT): Partial<Context> => ({
  ...{ ...stores, now: () => new Date(at), surface, origin },
});
const routine = (input: object = {}) => ({
  ...{ name: "Pause ads", schedule: "0 9 * * *" },
  task: { name: "command:function.apply", input: { name: NAME, code, ...input } },
});
const ask = async (name: string, input: object, signal?: AbortSignal) =>
  changesShown(
    runCommand,
    { ...apis.as("omar", more()), ...(signal && { signal }) },
    { name, input, alone: true },
  );
const run = async (name: string, input: object, surface?: Context["surface"]) =>
  apis.run("omar", name, input, more(surface));
const routines = async () => stores.routines.list({ owner: "omar@acme.com" });
const trials = async () => stores.work.list({ task: "command:routine.trial" });

/** A server that does the work that waits. */
function serve(): Worker {
  const contextOf = async (who: string) =>
    Promise.resolve(apis.as(who.replace("@acme.com", ""), more(SCHEDULE)));
  const kernel = openWork(
    apis.as("omar", more()),
    plainTasks(stores.routines, everyCommand, contextOf),
  );
  const worker = startWorker(kernel, { everyMs: 5, report: () => undefined });
  workers.push(worker);
  return worker;
}

const until = async (what: () => boolean | Promise<boolean>): Promise<void> => {
  while (!(await what())) {
    await Bun.sleep(5);
  }
};

const LISTS = { summary: containing("ads PATCH /ads/1") };

describe("the trial before a routine's function is allowed", () => {
  it("has the routine's 10 minutes, where a run in chat has its own", async () => {
    const takes = (ms: number) => {
      plays(async () => Promise.resolve(void jest.advanceTimersByTime(ms)));
    };
    jest.useFakeTimers();
    takes(9 * MINUTE);
    expect(await ask("routine.create", routine())).toMatchObject(LISTS);
    expect(await ask("function.apply", { name: NAME, code })).toMatchObject({
      refusal: containing("longer than 60 seconds"),
    });
    takes(11 * MINUTE);
    expect(await ask("routine.create", routine({ params: { a: 1 } }))).toMatchObject({
      refusal: containing("longer than 600 seconds"),
    });
    expect(apis.sent()).not.toContain(containing("PATCH"));
  });

  const get = async () => run("function.get", { name: NAME });

  it("runs once for the question and the yes, and again for other inputs or code", async () => {
    expect(await ask("routine.create", routine())).toMatchObject(LISTS);
    const { id } = answer(RoutineView, await run("routine.create", routine()));
    expect(ran).toBe(1);

    // Neither a new name nor the same task again is a new thing to allow.
    expect(await run("routine.update", { id, name: "Ads" })).toMatchObject({ ok: true });
    expect(ran).toBe(1);

    const other = { id, task: routine({ params: { a: 1 } }).task };
    expect(await ask("routine.update", other)).toMatchObject(LISTS);
    expect(await run("routine.update", other)).toMatchObject({ ok: true });
    expect(ran).toBe(2);

    await apis.publish("pause", `${SOURCE}    # And more.\n`);
    expect(await ask("routine.update", other)).toMatchObject({ refusal: containing("changed") });
    const { code: now } = answer(Type.Object({ code: Type.String() }), await get());
    const again = { id, task: routine({ code: now }).task };
    expect(await ask("routine.update", again)).toMatchObject(LISTS);
    expect(await run("routine.update", again)).toMatchObject({ ok: true });
    expect(ran).toBe(3);
  });

  it("shows a later question what the function would do by then", async () => {
    await ask("routine.create", routine());
    at += 11 * MINUTE;
    await ask("routine.create", routine());
    expect(ran).toBe(2);
  });

  it("isn't taken from another person's", async () => {
    await ask("routine.create", routine());
    await apis.run("maya", "routine.create", routine(), more());
    expect(ran).toBe(2);
  });

  it("waits in the routines' line, and holds up no chat", async () => {
    serve();
    const hold = Promise.withResolvers<undefined>();
    plays(async () => hold.promise);
    const asked = [1, 2, 3, 4, 5, 6].map(async (a) =>
      ask("routine.create", routine({ params: { a } })),
    );
    await until(() => ran === routineSlots());
    await until(async () => (await trials()).length === asked.length);
    plays(async () => Promise.resolve());
    expect(await run("function.run", { name: NAME })).toMatchObject({ ok: true });
    const waiting = (await trials()).filter(({ state }) => state === "ready");
    expect(waiting).toHaveLength(asked.length - routineSlots());
    hold.resolve(undefined);
    for (const shown of await Promise.all(asked)) {
      expect(shown).toMatchObject(LISTS);
    }
  });

  it("stops when the person stops the chat, and frees its place", async () => {
    serve();
    plays(async () => new Promise(() => undefined));
    const stop = new AbortController();
    const asked = ask("routine.create", routine(), stop.signal);
    await until(() => ran === 1);
    stop.abort();
    expect(await asked).toMatchObject({ refusal: containing("stopped") });
    expect(await trials()).toMatchObject([{ state: "stopped" }]);
    plays(async () => Promise.resolve());
    expect(await ask("routine.create", routine())).toMatchObject(LISTS);
    expect(await routines()).toEqual([]);
  });

  it("starts again after a restart, and makes no routine before the yes", async () => {
    const first = serve();
    plays(async () => new Promise(() => undefined));
    const left = ask("routine.create", routine());
    await until(() => ran === 1);
    await first.stop(1000);
    expect(await trials()).toMatchObject([{ state: "ready" }]);
    plays(async () => Promise.resolve());
    serve();
    // The chat asks its question again, and finds the trial that went on.
    expect(await ask("routine.create", routine())).toMatchObject(LISTS);
    expect(await left).toMatchObject(LISTS);
    expect(await trials()).toHaveLength(1);
    expect(await routines()).toEqual([]);
  });

  it("lets a call from outside chat come back for it, before a proxy gives up", async () => {
    serve();
    const hold = Promise.withResolvers<undefined>();
    plays(async () => hold.promise);
    const realNow = Date.now;
    const first = run("routine.create", routine(), CLI);
    await until(() => ran === 1);
    Date.now = () => realNow() + MINUTE;
    try {
      expect(said(await first)).toStartWith("still_checking: Dipper is still checking what");
    } finally {
      Date.now = realNow;
    }
    expect(await routines()).toEqual([]);
    hold.resolve(undefined);
    expect(await run("routine.create", routine(), CLI)).toMatchObject({ ok: true });
    expect(ran).toBe(1);
  });
});
