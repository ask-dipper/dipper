// The one way to run a saved function (concept/functions.md#where-it-runs): the same work, limits and
// places for a chat, the CLI and a routine. Whoever asks waits a little, and it goes on without them.
import { afterEach, beforeEach, describe, expect, it, jest, spyOn } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { join } from "node:path";
import { changesShown } from "../commands/approvals.ts";
import type { Context } from "../command.ts";
import { runId, start } from "../kernel/runs.ts";
import type { Run } from "../kernel/schema.ts";
import { startWorker, type Worker } from "../kernel/worker.ts";
import { OneRun } from "../loads/run-reader.ts";
import { everyCommand, runCommand } from "../registry.ts";
import { workOf } from "../routines/begin.ts";
import { plainTasks } from "../routines/plain.ts";
import { PLAIN_TASK, RoutineView } from "../routines/schema.ts";
import { containerSlots, longRoom, longSlots } from "../sandbox/turns.ts";
import { memoryStores } from "../stores.ts";
import { openWork } from "../tasks/open.ts";
import { adsApis, CHAT, containing, pauseAd, said, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";
import { FUNCTION_TASK } from "./background.ts";
import { memoryUsage } from "../usage/memory.ts";
import type { UsageEvent, UsageLog } from "../usage/events.ts";
import { usageLog } from "../usage/store.ts";
import { FunctionResult, StartedFunction } from "./schema.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Longer than any test lets pass, as the clock here runs ahead of what is really read and written. */
const GRACE = 60 * MINUTE;
const GB = 1024 ** 3;
const NAME = "workspace.pause";
const read = { connection: "ads", method: "GET", path: "/ads" } as const;

type Apis = Awaited<ReturnType<typeof adsApis>>;
type Ask = Parameters<NonNullable<Apis["world"]["play"]>>[0];

let apis: Apis;
let stores: ReturnType<typeof memoryStores>;
let worker: Worker;
/** Lets go of every function that is held. */
let hold: PromiseWithResolvers<undefined>;

const more = (extra: Partial<Context> = {}): Partial<Context> => ({
  ...{ ...stores, surface: CHAT, now: () => new Date() },
  ...extra,
});
const contextOf = async (who: string): Promise<Context> =>
  Promise.resolve(apis.as(who.replace("@acme.com", ""), more({ surface: SCHEDULE })));
const run = async (name: string, input: object, extra?: Partial<Context>, person = "omar") =>
  apis.run(person, name, input, more(extra));
const asked = async (): Promise<readonly Run[]> => stores.work.list({ task: FUNCTION_TASK });

function serve(extra: Partial<Context> = {}): void {
  const kernel = openWork(
    apis.as("omar", more()),
    plainTasks(stores.routines, everyCommand, async (who) => ({
      ...(await contextOf(who)),
      ...extra,
    })),
  );
  worker = startWorker(kernel, { everyMs: 5, report: () => undefined });
}

beforeEach(async () => {
  apis = await adsApis();
  stores = memoryStores((error) => {
    throw error;
  });
  hold = Promise.withResolvers();
  jest.useFakeTimers();
  serve();
});

afterEach(async () => {
  hold.resolve(undefined);
  jest.useRealTimers();
  await worker.stop(200);
});

/** Moves the clock, and gives what is really read and written a moment, so the clock can't outrun it. */
async function tick(ms: number): Promise<void> {
  jest.advanceTimersByTime(ms);
  Bun.sleepSync(1);
  await new Promise((go) => setImmediate(go));
}

/** Lets this much time pass, a second at a time, for whatever goes on meanwhile. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= SECOND) {
    await tick(Math.min(SECOND, left));
  }
}

/** Lets time pass until this is there. */
async function until<T>(found: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let tries = 0; tries < 3000; tries += 1) {
    const value = await found();
    if (value !== undefined) {
      return value;
    }
    // Slowly while someone waits for the answer, for 20 seconds, and faster after that.
    await tick(tries < 400 ? 50 : 500);
  }
  throw new Error("It never came.");
}

/** Lets time pass until this is over. */
async function over<T>(work: Promise<T>): Promise<T> {
  let settled = false;
  const outcome = work.finally(() => {
    settled = true;
  });
  outcome.catch(() => undefined); // It is thrown below.
  await until(() => settled || undefined);
  return outcome;
}

/** Fills every long place, and gives how to leave them. */
function fill(): () => void {
  const left = Array.from({ length: longSlots() }, () => longRoom.take());
  return () => {
    for (const leave of left) {
      leave?.();
    }
  };
}

const inState = async (id: string, state: Run["state"]): Promise<Run> =>
  until(async () => {
    const found = await stores.work.read(id);
    return found?.state === state ? found : undefined;
  });

/** Has each run of the function do this first and then wait, and counts them. */
function holding(first: (ask: Ask) => Promise<unknown>): { readonly begun: () => number } {
  let begun = 0;
  const held = hold.promise;
  apis.world.play = async (ask) => {
    begun += 1;
    await first(ask);
    await held;
  };
  return { begun: () => begun };
}

/** How a run ended, however long it took: "It ran.", or why it didn't. */
async function ending(name: string, input: object): Promise<string> {
  const reply = await over(run(name, input));
  if (!reply.ok || !Value.Check(StartedFunction, reply.result)) {
    return said(reply);
  }
  const { id } = reply.result.run;
  await until(async () => ((await stores.work.read(id))?.ended ?? null) !== null || undefined);
  const { status, reason = "" } = answer(OneRun, await run("run.get", { run: id }));
  return status === "succeeded" ? "It ran." : reason;
}

const reading = async (ask: Ask): Promise<unknown> => ask(read);

/** Runs it until it goes on by itself, and gives its run. */
const slow = async (name = "function.run", input: object = { name: NAME }): Promise<OneRun> =>
  answer(StartedFunction, await over(run(name, input))).run;

describe("a function run by itself", () => {
  it("answers at once when it is quick, as work of the person's own", async () => {
    apis.world.play = async (ask) => void (await reading(ask));
    const reply = await over(run("function.run", { name: NAME }));
    expect(answer(FunctionResult, reply)).toMatchObject({ function: NAME });
    expect(await asked()).toMatchObject([{ state: "done", person: "omar@acme.com" }]);
  });

  it("goes on without whoever asked after 20 seconds, and only they can read its answer", async () => {
    holding(reading);
    const { id, status } = await slow();
    expect(status).toBe("running");
    const waited = await over(run("run.wait", { run: id, seconds: 5 }));
    expect(waited).toMatchObject({ ok: true, result: { ended: false } });

    hold.resolve(undefined);
    await inState(id, "done");
    const mine = answer(OneRun, await run("run.get", { run: id }));
    expect(mine).toMatchObject({ job: NAME, status: "succeeded" });
    expect(mine.returned?.result).toMatchObject({ function: NAME });
    // An admin sees that there is work, and never what it found.
    const admin = await run("run.get", { run: id }, {}, "maya");
    expect(admin).toMatchObject({ ok: true, result: { task: FUNCTION_TASK } });
    expect(JSON.stringify(admin)).not.toContain("pause");
    expect(await run("run.get", { run: id }, {}, "ana")).toMatchObject({ ok: false });
  });

  it("has 10 minutes in chat, as in a routine", async () => {
    await apis.publish("count", '"""Counts."""\n\ndef run():\n    return {"values": {"n": 1}}\n');
    // One that reads for itself, and one that only calculates.
    for (const name of [NAME, "workspace.count"]) {
      apis.world.play = async () => {
        jest.advanceTimersByTime(11 * MINUTE);
        await hold.promise;
      };
      expect(await ending("function.run", { name })).toContain("longer than 10 minutes");
      apis.world.play = async (ask) => {
        await (name === NAME ? reading(ask) : undefined);
        jest.advanceTimersByTime(9 * MINUTE);
      };
      expect(await ending("function.run", { name })).toBe("It ran.");
    }
  });

  it("has an hour once the person accepts it, and says how to ask for that", async () => {
    apis.world.play = async (ask) => {
      await reading(ask);
      jest.advanceTimersByTime(11 * MINUTE);
      await reading(ask);
    };
    const input = { name: NAME };
    expect(await ending("function.run", input)).toContain("pastLimit: true");
    expect(await ending("function.run", { ...input, pastLimit: true })).toBe("It ran.");
    apis.world.play = async () => {
      jest.advanceTimersByTime(61 * MINUTE);
      await hold.promise;
    };
    expect(await ending("function.run", { ...input, pastLimit: true })).toBe(
      "The run stopped: it took longer than 1 hour.",
    );
  });

  // Each limit's last run that fits and first that doesn't, one to a test, since they take real time.
  it.each([
    { calls: 1000, mb: 0, ends: "It ran." },
    { calls: 1001, mb: 0, ends: "more than 1000 commands" },
    { calls: 9, mb: 11, ends: "It ran." },
    { calls: 10, mb: 11, ends: "more than 100 MB" },
  ])(
    "has 1,000 calls and 100 MB in chat, as in a routine: $calls calls of $mb MB",
    async ({ calls, mb, ends }) => {
      jest.useRealTimers();
      if (mb > 0) {
        apis.world.reply = () => new Response("a".repeat(mb * 1024 ** 2));
      }
      apis.world.play = async (ask) => {
        for (let i = 0; i < calls; i += 1) {
          await reading(ask);
        }
      };
      expect(said(await run("function.run", { name: NAME }))).toContain(ends);
    },
  );

  it("is recorded once, by its own run", async () => {
    apis.world.play = async (ask) => void (await reading(ask));
    const events: UsageEvent[] = [];
    const usage: UsageLog = {
      ...usageLog(memoryUsage(), () => undefined),
      record: (each) => events.push(each),
    };
    await worker.stop(0);
    serve({ usage });
    await over(run("function.run", { name: NAME }, { usage }));
    expect(events.filter(({ command }) => command === "function.run")).toHaveLength(1);
  });

  it("holds up no quick one, however many long ones there are", async () => {
    const { begun } = holding(reading);
    const many = containerSlots() + longSlots() + 1;
    const ids: string[] = [];
    for (let i = 0; i < many; i += 1) {
      ids.push((await slow("function.run", { name: NAME, params: {} })).id);
    }
    // Each has its minute in turn. Then some have a long place, and the others wait for one.
    const settled = async (): Promise<true | undefined> => {
      const all = await asked();
      const waits = all.filter(({ state, memo }) => state === "waiting" && memo !== null);
      const going = all.filter(({ state }) => state === "running");
      return (going.length === longSlots() && waits.length === many - longSlots()) || undefined;
    };
    await until(settled);
    expect(begun()).toBe(many);

    apis.world.play = async (ask) => void (await reading(ask));
    expect(said(await over(run("function.run", { name: NAME })))).toBe("It ran.");
    hold.resolve(undefined);
    for (const id of ids) {
      await inState(id, "done");
    }
  }, 30_000);
});

describe("one that takes more than a minute while every long place is taken", () => {
  const LINE = { state: "waiting", memo: { long: true } } as const;
  let leave: () => void;
  beforeEach(() => {
    leave = fill();
  });
  afterEach(() => {
    leave();
  });
  const inLine = async (id: string): Promise<true | undefined> =>
    until(async () => Bun.deepMatch(LINE, (await stores.work.read(id)) ?? {}) || undefined);
  const applied = async () => ({ name: NAME, code: (await over(apis.shown())).code });

  it("starts over once, when it has a long place, and then runs to its end", async () => {
    const input = await applied();
    const { begun } = holding(reading);
    const { id } = await slow("function.apply", input);
    await inLine(id);
    await pass(MINUTE);
    expect(begun()).toBe(1);
    leave();
    await until(() => begun() === 2 || undefined);
    const last = fill();
    await pass(5 * MINUTE);
    hold.resolve(undefined);
    await inState(id, "done");
    last();
    expect(begun()).toBe(2);
  });

  it("goes on where it is once it has changed something", async () => {
    const input = await applied();
    const { begun } = holding(async (ask) => ask(pauseAd(1)));
    const before = apis.world.asked.length;
    const { id } = await slow("function.apply", input);
    await pass(5 * MINUTE);
    expect(await stores.work.read(id)).toMatchObject({ state: "running", memo: null });
    hold.resolve(undefined);
    await inState(id, "done");
    expect(begun()).toBe(1);
    expect(apis.world.asked.length - before).toBe(1);
  });

  it("sends nothing it asks for just as it is told to start over", async () => {
    const input = await applied();
    const told = Promise.withResolvers<undefined>();
    let begun = 0;
    apis.world.play = async (ask) => {
      begun += 1;
      await reading(ask);
      await told.promise;
      await ask(pauseAd(1));
    };
    // The function goes on in the very moment Dipper finds no place for it.
    const take = spyOn(longRoom, "take").mockImplementation(() => {
      told.resolve(undefined);
      return undefined;
    });
    const { id } = await slow("function.apply", input);
    await inLine(id);
    const changes = (): number =>
      apis.world.asked.filter(({ method }) => method === "PATCH").length;
    await pass(2 * SECOND);
    expect(changes()).toBe(0);
    take.mockRestore();
    leave();
    await inState(id, "done");
    expect([begun, changes()]).toEqual([2, 1]);
  });
});

describe("stopping one", () => {
  const applied = async () => ({ name: NAME, code: (await over(apis.shown())).code });

  it("is run.cancel's, for its own person whatever their role, once it goes on by itself", async () => {
    let sends = 0;
    apis.world.play = async (ask) => {
      for (;;) {
        await ask(pauseAd(1));
        sends += 1;
        await new Promise((go) => setImmediate(go));
      }
    };
    const { id } = await slow();
    expect(await run("run.cancel", { run: id }, {}, "ana")).toMatchObject({ ok: false });
    expect(await run("run.cancel", { run: id })).toMatchObject({
      result: { run: { status: "canceled" } },
    });
    await pass(2 * SECOND);
    const then = sends;
    await pass(2 * SECOND);
    expect(sends).toBe(then);
  });

  it("takes an editor's own function, and no other work of theirs", async () => {
    await apis.publish("count", '"""Counts."""\n\ndef run():\n    return {"values": {"n": 1}}\n');
    apis.world.play = async () => hold.promise;
    const input = { name: "workspace.count" };
    const { id } = answer(StartedFunction, await over(run("function.run", input, {}, "ana"))).run;
    expect(await run("run.cancel", { run: id }, {}, "li")).toMatchObject({
      error: { code: "forbidden" },
    });
    expect(await run("run.cancel", { run: id }, {}, "ana")).toMatchObject({ ok: true });
    const other = await run("run.start", { title: "Look into sales" }, {}, "ana");
    const { id: started } = answer(Type.Object({ id: Type.String() }), other);
    expect(await run("run.cancel", { run: started }, {}, "ana")).toMatchObject({
      error: { code: "forbidden" },
    });
  });

  it.each(["the chat's Stop", "the server stopping"])(
    "is %s too, while someone still waits for it",
    async (how) => {
      const { begun } = holding(reading);
      const end = new AbortController();
      const reply = run("function.run", { name: NAME }, { signal: end.signal });
      await until(() => begun() > 0 || undefined);
      if (how === "the chat's Stop") {
        end.abort();
      } else {
        await over(worker.stop(GRACE));
      }
      expect(await over(reply)).toMatchObject({ ok: false });
      expect(await asked()).toMatchObject([{ state: "stopped" }]);
    },
  );

  it.each([
    { first: pauseAd(1), ends: { result: { error: containing("1 change already went through") } } },
    // It changed nothing, so the next server runs it from the start.
    { first: read, ends: { state: "waiting", result: null } },
  ])("with the server never makes a change twice: $first.method", async ({ first, ends }) => {
    const input = await applied();
    const { begun } = holding(async (ask) => ask(first));
    const { id } = await slow("function.apply", input);
    const before = apis.world.asked.length;
    await over(worker.stop(GRACE));
    expect(await stores.work.read(id)).toMatchObject(ends);
    serve();
    const again = first.method === "GET" ? 1 : 0;
    await until(() => begun() === 1 + again || undefined);
    await pass(5 * SECOND);
    hold.resolve(undefined);
    await inState(id, "done");
    expect(begun()).toBe(1 + again);
    expect(apis.world.asked.length - before).toBe(again);
  });
});

describe("the changes a person is asked about", () => {
  let code: string;
  let times: number;
  beforeEach(async () => {
    ({ code } = await over(apis.shown()));
    times = 0;
    apis.world.play = async (ask) => {
      times += 1;
      await ask(pauseAd(1));
    };
  });
  const ask = async (extra: object = {}, person = "omar") =>
    over(
      changesShown(runCommand, apis.as(person, more()), {
        ...{ name: "function.apply", input: { name: NAME, code, ...extra }, alone: true },
      }),
    );
  const CHANGES = { summary: containing("/ads/1") };

  it("are those of the same dry run in the last 10 minutes, or of a new one", async () => {
    await over(run("function.run", { name: NAME }));
    expect(await ask()).toMatchObject(CHANGES);
    expect(await ask({ limit: 3 })).toMatchObject(CHANGES);
    expect(times).toBe(1);
    await pass(11 * MINUTE);
    expect(await ask()).toMatchObject(CHANGES);
    expect(times).toBe(2);
  });

  it("are never another person's, or those of other inputs, code or a draft", async () => {
    await over(run("function.run", { name: NAME }));
    await ask({}, "maya");
    expect(times).toBe(2);
    // It takes no such input, so this gets nothing rather than what the other inputs gave.
    const other = await ask({ params: { day: "monday" } });
    expect(other).toMatchObject({ refusal: containing("day") });
    // A draft of the same code, while the published one hasn't been run for a while.
    await pass(11 * MINUTE);
    const source = await Bun.file(join(apis.as("omar").repoDir, "functions/pause.py")).text();
    await over(run("function.draft", { name: NAME, source }));
    await over(run("function.run", { name: NAME, draft: true }));
    expect(times).toBe(3);
    await ask();
    expect(times).toBe(4);
    await apis.publish("pause", source.replace("PAUSED", "ENABLED"));
    expect(await ask()).toMatchObject({ refusal: containing("code") });
    expect(times).toBe(4);
  });

  it("are never those of someone who had the address before", async () => {
    await over(run("function.run", { name: NAME }));
    await stores.work.retirePerson("omar@acme.com", "omar@acme.com (former)");
    expect(await ask()).toMatchObject(CHANGES);
    expect(times).toBe(2);
  });

  it("are never read in a shared chat with what only a private one may read", async () => {
    apis.world.play = async (each, _use, call) => {
      await call("memory.list", {});
      await each(pauseAd(1));
    };
    const inChat = async (shared: boolean) =>
      over(
        run(
          "function.run",
          { name: NAME },
          {
            origin: { conversation: "c1", ...(shared && { shared: true as const }) },
            recentRun: true,
          },
        ),
      );
    // It gets as far as the memory, which this workspace hasn't set up.
    expect(said(await inChat(false))).toContain("before using personal memory");
    expect(said(await inChat(true))).toContain("Use a private chat");
  });

  it("are never none because the dry run failed or was stopped", async () => {
    apis.world.play = async () => Promise.reject(new Error("no such ad"));
    expect(await ending("function.run", { name: NAME })).toContain("no such ad");
    const failed = await ask();
    expect(failed).toMatchObject({ refusal: containing("no such ad") });
    holding(reading);
    const { id } = await slow();
    await run("run.cancel", { run: id });
    apis.world.play = async (each) => void (await each(pauseAd(1)));
    expect(await ask()).toMatchObject(CHANGES);
  });

  it.each(["function.apply", "routine.create"])(
    "wait for a slow run, which is started once, for %s",
    async (name) => {
      const { begun } = holding(async (each) => each(pauseAd(1)));
      const input = { name: NAME, code };
      const call =
        name === "function.apply"
          ? input
          : { name: "Ads", schedule: "0 9 * * *", task: { name: "command:function.apply", input } };
      const shown = async () =>
        over(changesShown(runCommand, apis.as("omar", more()), { name, input: call, alone: true }));
      const first = await shown();
      expect(first).toMatchObject({ refusal: containing("still working out") });
      const [going] = (await asked()).filter(({ state }) => state === "running");
      const id = going?.id ?? "";
      expect(first).toMatchObject({ started: { run: { id } } });
      expect(await shown()).toMatchObject({ started: { run: { id } } });
      hold.resolve(undefined);
      await inState(id, "done");
      expect(await shown()).toMatchObject(CHANGES);
      expect(begun()).toBe(1);
    },
  );
});

it("is what a routine's run does too, with the owner's yes from when it was set up", async () => {
  const { code } = await over(apis.shown());
  const task = { name: "command:function.apply", input: { name: NAME, code } };
  const schedule = { name: "Ads", schedule: "0 9 * * *", task };
  const { id } = answer(RoutineView, await over(run("routine.create", schedule)));
  apis.world.play = async (ask) => {
    await ask(pauseAd(1));
    jest.advanceTimersByTime(9 * MINUTE);
  };
  const routine = await stores.routines.get(id);
  if (routine === undefined) {
    throw new Error("The routine wasn't kept.");
  }
  const kernel = openWork(
    apis.as("omar", more()),
    plainTasks(stores.routines, everyCommand, contextOf),
  );
  await start(
    kernel,
    { person: "omar@acme.com", via: "clock" },
    {
      ...{ task: PLAIN_TASK, key: "due", input: { ...workOf(routine, new Date()), manual: true } },
    },
  );
  await inState(runId("due"), "done");
  expect(await stores.work.children(runId("due"))).toMatchObject([
    { task: FUNCTION_TASK, state: "done", result: { text: containing("Made 1 change") } },
  ]);
});

describe("the long places", () => {
  it.each([
    { cores: 2, gb: 4, places: 1 },
    { cores: 6, gb: 16, places: 1 },
    { cores: 8, gb: 16, places: 2 },
    { cores: 32, gb: 128, places: 2 },
  ])("are $places on $cores cores and $gb GB", ({ cores, gb, places }) => {
    expect(longSlots(containerSlots(cores, gb * GB))).toBe(places);
  });
});
