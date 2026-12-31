// Saved functions that outstay the quick places (concept/functions.md#where-it-runs), in this test
// stack's sandbox image and on its Postgres: one that ends, one that is stopped, and those under way
// when the server restarts. They may stay a minute, which is 3 seconds here. background.test.ts
// lets the whole minute pass on a clock of its own.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "bun:test";
import { setTimeout as pause } from "node:timers/promises";
import type { Context } from "../command.ts";
import { readTestStack } from "../config.ts";
import { runId, start } from "../kernel/runs.ts";
import type { Run } from "../kernel/schema.ts";
import type { Kernel } from "../kernel/types.ts";
import { startWorker, type Worker } from "../kernel/worker.ts";
import { everyCommand } from "../registry.ts";
import { OneRun } from "../loads/run-reader.ts";
import { plainTasks } from "../routines/plain.ts";
import { dockerSandbox } from "../sandbox/docker.ts";
import { longRoom, longSlots } from "../sandbox/turns.ts";
import { postgresStores } from "../stores.ts";
import { openWork } from "../tasks/open.ts";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { ADS, CHAT, containing, outsideApis, type Apis } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";
import { FUNCTION_TASK } from "./background.ts";
import { FunctionResult, StartedFunction } from "./schema.ts";

const DATABASE = "dipper_functions_test";
const databases = testDatabases(DATABASE);
const SECOND = 1000;
/** How long a function may keep a quick place here. */
const QUICK_MS = 3 * SECOND;

/** Asks the tool each second whether to go on, once it has done this first. */
const waits = (first: string): string => `"""Waits as long as the tool says."""
import time
import dipper

def run():
    ads = dipper.http("ads")
    ${first}
    looks = 0
    while ads.get("/more").json()["more"]:
        looks += 1
        time.sleep(1)
    return {"summary": "Done.", "looks": looks}
`;

let stores: Awaited<ReturnType<typeof postgresStores>>;
let apis: Apis;
let kernel: Kernel;
let worker: Worker;
/** Whether the tool has the function go on. */
let goesOn: boolean;

const more = (): Partial<Context> => ({
  ...{ ...stores, surface: CHAT, now: () => new Date() },
  sandbox: dockerSandbox(readTestStack().sandbox),
});
const run = async (name: string, input: object) => apis.run("omar", name, input, more());
const asked = (method: string): number =>
  apis.world.asked.filter((request) => request.method === method).length;

function serve(): void {
  const contextOf = async (who: string): Promise<Context> =>
    Promise.resolve(apis.as(who.replace("@acme.com", ""), more()));
  kernel = openWork(
    apis.as("omar", more()),
    plainTasks(stores.routines, everyCommand, contextOf, QUICK_MS),
  );
  worker = startWorker(kernel, { report: fail });
}

beforeAll(async () => {
  stores = await postgresStores(databases.urlOf(DATABASE), fail, { makeTables: true });
});
afterAll(async () => {
  await stores.close();
});

beforeEach(async () => {
  apis = await outsideApis();
  apis.world.reply = () => Response.json({ more: goesOn });
  await apis.publish("reads", waits("pass"));
  await apis.publish("changes", waits('ads.post("/begun")'));
  await apis.run("omar", "connection.save", ADS);
  serve();
});
afterEach(async () => {
  await worker.stop(5 * SECOND);
});

/** How many of the long places are taken. */
function longOnes(): number {
  const left = Array.from({ length: longSlots() }, () => longRoom.take());
  for (const leave of left) {
    leave?.();
  }
  return left.filter((leave) => leave === undefined).length;
}

/** Gives the run once it has moved to a long place, still under way. */
async function outstayed(id: string): Promise<string> {
  await eventually(
    () => {
      expect(longOnes()).toBe(1);
    },
    { timeout: 20 * SECOND },
  );
  expect(await stores.work.read(id)).toMatchObject({ state: "running" });
  return id;
}

/**
 * Starts it as work that nobody waits for, as a routine does, and gives its run once it is in a long
 * place. A run that someone still waits for would stop with the server.
 */
async function longRun(command: string, input: object): Promise<string> {
  goesOn = true;
  const key = randomUUID();
  await start(
    kernel,
    { person: "omar@acme.com", via: "person" },
    {
      ...{ task: FUNCTION_TASK, key, input: { command, input, surface: CHAT } },
      allowed: "They ran it.",
    },
  );
  return outstayed(runId(key));
}

async function ended(id: string): Promise<Run | undefined> {
  await run("run.wait", { run: id, seconds: 60 });
  return stores.work.read(id);
}

it("goes on past its time in a quick place to its end, in one go", async () => {
  goesOn = true;
  // Whoever asked gets its run after 20 seconds.
  const { id } = answer(
    StartedFunction,
    await run("function.run", { name: "workspace.reads" }),
  ).run;
  await outstayed(id);
  goesOn = false;
  expect(await ended(id)).toMatchObject({
    state: "done",
    result: { result: { summary: "Done." } },
  });
  const { returned } = answer(OneRun, await run("run.get", { run: id }));
  const looks = Number(
    answer(FunctionResult, { ok: true, result: returned?.result }).values["looks"],
  );
  expect(looks).toBeGreaterThan(QUICK_MS / SECOND);
  expect(asked("GET")).toBe(looks + 1);
}, 90_000);

it("ends in the sandbox too when its person stops it", async () => {
  const id = await longRun("function.run", { name: "workspace.reads" });
  expect(await run("run.cancel", { run: id })).toMatchObject({ ok: true });
  await pause(5 * SECOND);
  const looks = asked("GET");
  await pause(5 * SECOND);
  expect(asked("GET")).toBe(looks);
  expect(await stores.work.read(id)).toMatchObject({ state: "stopped" });
}, 90_000);

it("starts again after a restart when it had changed nothing", async () => {
  const id = await longRun("function.run", { name: "workspace.reads" });
  await worker.stop(5 * SECOND);
  const looks = asked("GET");
  await pause(3 * SECOND);
  expect(asked("GET")).toBe(looks);
  goesOn = false;
  serve();
  expect(await ended(id)).toMatchObject({
    state: "done",
    result: { result: { values: { looks: 0 } } },
  });
}, 90_000);

it("is never made twice after a restart when it had changed something", async () => {
  const input = { name: "workspace.changes" };
  goesOn = false;
  const { changes } = answer(FunctionResult, await run("function.run", input));
  expect(changes).toMatchObject({ requests: ["ads POST /begun"] });
  expect(asked("POST")).toBe(0);

  const id = await longRun("function.apply", { ...input, code: changes?.code });
  await eventually(
    () => {
      expect(asked("POST")).toBe(1);
    },
    { timeout: 20 * SECOND },
  );
  await worker.stop(5 * SECOND);
  serve();
  await pause(5 * SECOND);
  expect(await stores.work.read(id)).toMatchObject({
    state: "done",
    result: { code: "partway", error: containing("1 change already went through") },
  });
  expect(asked("POST")).toBe(1);
}, 90_000);
