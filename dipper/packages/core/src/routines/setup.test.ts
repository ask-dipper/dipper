// What is looked at when a routine is made or changed, so one that can't work isn't kept as if it
// could: the data its task reads, and whether there is a chat for its prompt.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { memoryJobs } from "../jobs/store.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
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
    routines: withRuns(memoryRoutines(), memoryJobs()),
  };
});

const run = async (name: string, input: object, more: Partial<Context> = {}) =>
  runCommand(name, input, { ...context, ...more });
const made = async (input: object, more?: Partial<Context>) =>
  answer(RoutineView, await run("routine.create", { name: "Daily", schedule, ...input }, more));

describe("a task that reads data", () => {
  it("can still be renamed once its measure is gone", async () => {
    const { id } = await made({ task: reads("orders.count") });
    fake.members.set("everyone", [{ name: "orders.returned", kind: "measure" }]);
    expect(await run("routine.update", { id, name: "Each day" })).toMatchObject({
      ok: true,
      result: { name: "Each day" },
    });
  });
});
