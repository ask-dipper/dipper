// The room a function gets when a routine runs it (concept/routines.md#a-routine-without-ai): more
// time, calls and results than in chat, in a line of its own.
import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import type { Context } from "../command.ts";
import { containerSlots, routineSlots } from "../sandbox/turns.ts";
import { startWorker, type Worker } from "../kernel/worker.ts";
import { runId, start } from "../kernel/runs.ts";
import { everyCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { openWork } from "../tasks/open.ts";
import { adsApis, CHAT, containing, pauseAd, said, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { workOf } from "./begin.ts";
import { plainTasks } from "./plain.ts";
import { PLAIN_TASK, RoutineView } from "./schema.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const GB = 1024 ** 3;
const read = { connection: "ads", method: "GET", path: "/ads" } as const;

let apis: Awaited<ReturnType<typeof adsApis>>;
let stores: ReturnType<typeof memoryStores>;
let at: number;
const workers: Worker[] = [];

beforeEach(async () => {
  apis = await adsApis();
  stores = memoryStores((error) => {
    throw error;
  });
  at = new Date("2026-11-18T13:30:00.000Z").getTime();
});

afterEach(async () => {
  jest.useRealTimers();
  await Promise.all(workers.splice(0).map(async (worker) => worker.stop(20)));
});

const more = (surface: Context["surface"] = CHAT): Partial<Context> => ({
  ...{ ...stores, now: () => new Date(at), surface },
});
const contextOf = async (who: string) =>
  Promise.resolve(apis.as(who.replace("@acme.com", ""), more(SCHEDULE)));

/** A routine that runs the function, made while the function does as little as `world` says. */
async function routineOf(command: "function.run" | "function.apply", name = "workspace.pause") {
  const { code } = await apis.shown();
  const task = {
    name: `command:${command}`,
    input: { name, ...(command === "function.apply" ? { code } : {}) },
  };
  const made = await apis.run(
    "omar",
    "routine.create",
    { name: "Ads", schedule: "0 9 * * *", task },
    more(),
  );
  return answer(RoutineView, made).id;
}

async function nextDay(id: string): Promise<string> {
  at += DAY;
  await dueRoutines(apis.as("omar", more()), undefined, contextOf);
  const inbox = await stores.inbox.get("omar@acme.com", `routine-${id}`);
  return inbox?.messages.at(-1)?.text ?? "";
}

/** A server that runs what is due, and how to have the routine be due now. */
async function serving(id: string) {
  const kernel = openWork(
    apis.as("omar", more()),
    plainTasks(stores.routines, everyCommand, contextOf),
  );
  const worker = startWorker(kernel, { everyMs: 5, report: () => undefined });
  workers.push(worker);
  const routine = (await stores.routines.get(id)) ?? expect.unreachable();
  const by = { person: "omar@acme.com", via: "clock" } as const;
  const input = { ...workOf(routine, new Date(at)), manual: true };
  return {
    worker,
    /** Gives the run that does the routine's task. */
    begin: async (key: string) => {
      await start(kernel, by, { task: PLAIN_TASK, input, key });
      return `${runId(key)}.task`;
    },
  };
}

/** Has the function take this long, on a clock that jumps there once its code runs. */
function takes(ms: number): void {
  apis.world.play = async (ask) => {
    await ask(read);
    jest.advanceTimersByTime(ms);
    await ask(pauseAd(1));
  };
  jest.useFakeTimers();
}

describe("a function a routine runs", () => {
  it.each(["function.run", "function.apply"] as const)(
    "gets 10 minutes, by %s",
    async (command) => {
      const id = await routineOf(command);
      takes(9 * MINUTE);
      expect(await nextDay(id)).toContain(
        command === "function.run" ? "It would make 1 change" : "Made 1 change",
      );
      takes(11 * MINUTE);
      expect(await nextDay(id)).toContain("it took longer than 600 seconds");
    },
  );

  it("gets 1,000 calls and 100 MB, where chat has 100 and 10", async () => {
    const id = await routineOf("function.run");
    let calls = 1000;
    apis.world.play = async (ask) => {
      for (let i = 0; i < calls; i += 1) {
        await ask(read);
      }
    };
    const inChat = async () =>
      apis.run("omar", "function.run", { name: "workspace.pause" }, more());
    expect(await nextDay(id)).not.toContain("stopped");
    expect(said(await inChat())).toContain("more than 100 commands");
    calls = 1001;
    expect(await nextDay(id)).toContain("more than 1000 commands");

    calls = 9;
    apis.world.reply = () => new Response("a".repeat(11 * 1024 ** 2));
    expect(await nextDay(id)).not.toContain("stopped");
    expect(said(await inChat())).toContain("more than 10 MB");
    calls = 10;
    expect(await nextDay(id)).toContain("more than 100 MB");
  });

  it("gets 10 minutes when it reads nothing for itself too", async () => {
    await apis.publish(
      "count",
      '"""Counts to one."""\n\ndef run():\n    return {"values": {"n": 1}}\n',
    );
    const id = await routineOf("function.run", "workspace.count");
    apis.world.play = async () => Promise.resolve(void jest.advanceTimersByTime(9 * MINUTE));
    jest.useFakeTimers();
    expect(await nextDay(id)).toContain("Orders grew");
    const inChat = await apis.run("omar", "function.run", { name: "workspace.count" }, more());
    expect(said(inChat)).toContain("longer than 60 seconds");
  });

  it("holds up neither chat nor another routine, however many wait", async () => {
    const id = await routineOf("function.run");
    const hold = Promise.withResolvers<undefined>();
    let long = 0;
    apis.world.play = async (ask) => {
      long += 1;
      await hold.promise;
      await ask(read);
    };
    const { begin } = await serving(id);
    const ids: string[] = [];
    for (const key of ["a", "b", "c", "d", "e", "f"]) {
      ids.push(await begin(key));
    }
    while (long < routineSlots()) {
      await Bun.sleep(5);
    }
    apis.world.play = async (ask) => {
      await ask(read);
    };
    const inChat = await apis.run("omar", "function.run", { name: "workspace.pause" }, more());
    expect(inChat).toMatchObject({ ok: true });
    const waits = await Promise.all(ids.map(async (each) => stores.work.read(each)));
    expect(waits.filter((run) => run?.state === "ready" && !run.began)).toHaveLength(
      ids.length - routineSlots(),
    );
    hold.resolve(undefined);
    for (const each of ids) {
      while ((await stores.work.read(each))?.state !== "done") {
        await Bun.sleep(5);
      }
    }
  });

  it.each([
    {
      first: pauseAd(1),
      ends: { state: "done", result: { fatal: true, error: containing("1 change already went") } },
    },
    // It changed nothing, so the next server runs it from the start.
    { first: read, ends: { state: "ready", result: null } },
  ])(
    "stops with the server, and says what it changed by then: $first.method",
    async ({ first, ends }) => {
      const id = await routineOf("function.apply");
      const asked = Promise.withResolvers<undefined>();
      apis.world.play = async (ask) => {
        await ask(first);
        asked.resolve(undefined);
        await new Promise(() => undefined);
      };
      const { begin, worker } = await serving(id);
      const task = await begin("a");
      await asked.promise;
      await worker.stop(1000);
      expect(await stores.work.read(task)).toMatchObject(ends);
      expect(apis.world.asked).toHaveLength(1);
    },
  );
});

describe("the places for them", () => {
  it.each([
    { cores: 2, gb: 4, places: 1 },
    { cores: 6, gb: 16, places: 1 },
    { cores: 8, gb: 16, places: 2 },
    { cores: 32, gb: 128, places: 2 },
  ])("are $places on $cores cores and $gb GB", ({ cores, gb, places }) => {
    expect(routineSlots(containerSlots(cores, gb * GB))).toBe(places);
  });
});
