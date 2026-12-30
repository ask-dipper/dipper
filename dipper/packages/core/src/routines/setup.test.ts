// What is looked at when a routine is made or changed, so one that can't work isn't kept as if it
// could: the data its task reads, and whether there is a chat for its prompt.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import Type from "typebox";
import type { Context } from "../command.ts";
import { memoryWork } from "../kernel/store.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";
import { answer } from "../test/result.ts";
import { fakeRunner } from "../test/routines.ts";
import { withRuns } from "./history.ts";
import { RoutineView } from "./schema.ts";
import { memoryRoutines } from "./store.ts";

const fake = salesCube();
const schedule = "0 9 * * *";
const reads = (measure: string) => ({
  name: "command:query.run",
  input: { measures: [measure] },
});
let context: Context;

beforeEach(async () => {
  context = {
    ...fake.as("ana@acme.com", await clientRepo(false)),
    routines: withRuns(memoryRoutines(), memoryWork()),
  };
});

const run = async (name: string, input: object, more: Partial<Context> = {}) =>
  runCommand(name, input, { ...context, ...more });
const made = async (input: object, more?: Partial<Context>) =>
  answer(RoutineView, await run("routine.create", { name: "Daily", schedule, ...input }, more));

describe("a task that reads data", () => {
  it.each([
    ["isn't in the model", "orders.nope", "invalid_input", /orders\.nope isn't in the Cube model/u],
    ["its owner can't see", "orders.cogs", "restricted", /orders\.cogs/u],
  ])("is refused on a measure that %s", async (_what, measure, code, message) => {
    const no = { ok: false, error: { code, message: matching(message) } };
    const input = { name: "Daily", schedule, task: reads(measure) };
    expect(await run("routine.create", input)).toMatchObject(no);
    const { id } = await made({ task: reads("orders.count") });
    expect(await run("routine.update", { id, task: reads(measure) })).toMatchObject(no);
    expect(fake.queries).toEqual([]);
  });

  it("can still be renamed once its measure is gone", async () => {
    const { id } = await made({ task: reads("orders.count") });
    fake.members.set("everyone", [{ name: "orders.returned", kind: "measure" }]);
    expect(await run("routine.update", { id, name: "Each day" })).toMatchObject({
      ok: true,
      result: { name: "Each day" },
    });
  });
});

describe("a prompt while chat is off", () => {
  const OFF = "models: { primary: openai/gpt-5, enabled: false }\n";
  const says = async (text: string) =>
    writeFile(join(context.repoDir, "dipper.config.yaml"), `timezone: America/New_York\n${text}`);
  const waiting: unknown = matching(
    /^Its AI work waits until chat is on\. An admin turned AI chat off\./u,
  );

  it("is kept, and says why it waits until chat is on", async () => {
    await says(OFF);
    const routine = await made({ prompt: "Sum up sales." });
    const { id } = routine;
    expect(routine).toMatchObject({ state: "active", waiting });
    const asked = { id, prompt: "Sum up orders." };
    expect(await run("routine.update", asked)).toMatchObject({ result: { waiting } });
    const list = await run("routine.list", {});
    expect(list).toMatchObject({ result: [{ id, waiting }] });
    const paused = answer(RoutineView, await run("routine.pause", { id }));
    expect(paused.waiting).toBeUndefined();

    await run("routine.resume", { id });
    const runner = fakeRunner();
    const on = answer(RoutineView, await run("routine.get", { id }, { routineRunner: runner }));
    expect(on.waiting).toBeUndefined();
  });

  it("says there is no AI model yet", async () => {
    await says("");
    expect(await made({ prompt: "Sum up sales." })).toMatchObject({
      waiting: matching(/Chat isn't set up/u),
    });
  });

  it("says what the chat's own server says", async () => {
    const off = "This workspace's AI key is missing.";
    const routineRunner = fakeRunner({ off: async () => Promise.resolve(off) });
    expect(await made({ prompt: "Sum up sales." }, { routineRunner })).toMatchObject({
      waiting: `Its AI work waits until chat is on. ${off}`,
    });
  });

  it("holds nothing back that needs no AI", async () => {
    await says(OFF);
    await made({ task: reads("orders.count") });
    const [task] = answer(Type.Array(RoutineView), await run("routine.list", {}));
    expect(task?.waiting).toBeUndefined();
  });
});
