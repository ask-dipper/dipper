import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { ACCESS } from "../commands/client-repo.ts";
import { testContext } from "../test/context.ts";
import type { RoutineRunner, RoutineTurnResult } from "./runner.ts";
import { updateRoutine } from "./lifecycle.ts";
import { runDueRoutines } from "./scheduler.ts";
import type { Routine } from "./schema.ts";
import { memoryRoutines } from "./store.ts";
import { recordRoutineOutcome } from "./validate.ts";

const MADE = "2026-11-18T13:00:00.000Z";
const RUN_AT = "2026-11-18T14:00:00.000Z";
const LATER = "2026-11-18T18:00:00.000Z";
const ENDED = { conversation: "c1", costUsd: 0.1, summary: "Up.", error: null };

const RAN: RoutineTurnResult = { outcome: "ran", ...ENDED };
const WAITING: RoutineTurnResult = {
  outcome: "waiting",
  ...ENDED,
  summary: null,
  continuation: { beforeCost: 0, timezone: "UTC", delivery: "always", updatedAt: MADE },
};

/** A one-off due at RUN_AT, with `during` done while each of its runs goes. */
async function oneOff(during: () => Promise<unknown>, result = RAN) {
  const store = memoryRoutines();
  let clock = new Date("2026-11-18T14:00:05.000Z");
  const context = testContext({
    person: findPerson(ACCESS, "maya@acme.com"),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    repoDir: "/nowhere",
    routines: store,
    now: () => clock,
  });
  await store.create({
    id: "r1",
    owner: context.person.email,
    name: "Check sales",
    kind: "one_off",
    schedule: null,
    runAt: RUN_AT,
    prompt: "How were sales?",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: "c1",
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: MADE,
    updatedAt: MADE,
  });
  const starts: string[] = [];
  const runner: RoutineRunner = {
    createConversation: async () => Promise.resolve("c1"),
    hasConversation: async () => Promise.resolve(true),
    start: async (_, { requestId }) => {
      starts.push(requestId);
      const settled = during().then(() => result);
      return Promise.resolve({ conversation: "c1", settled });
    },
  };
  return {
    store,
    starts,
    edit: async (changes: { name?: string; runAt?: string }) =>
      updateRoutine(context, { id: "r1", ...changes }),
    routine: async (): Promise<Routine> => {
      const found = await store.get("r1");
      if (found === undefined) {
        throw new Error("The routine is gone.");
      }
      return found;
    },
    pass: async (at: string) => {
      clock = new Date(at);
      await runDueRoutines({
        store,
        runner,
        settings: async () => Promise.resolve({ timezone: "UTC" }),
        contextOf: async () => Promise.resolve(context),
        now: () => clock,
        report: (error) => {
          throw error;
        },
      });
    },
  };
}

type OneOff = Awaited<ReturnType<typeof oneOff>>;

/** A one-off edited with these changes while its first run goes. */
async function editedDuring(changes: { name?: string; runAt?: string }): Promise<OneOff> {
  let edits = 0;
  const made = await oneOff(async () => {
    edits += 1;
    return edits === 1 ? made.edit(changes) : undefined;
  });
  return made;
}

it("completes a one-off its owner renames while it runs", async () => {
  const made = await editedDuring({ name: "Check orders" });
  await made.pass("2026-11-18T14:00:05.000Z");
  expect(await made.routine()).toMatchObject({ state: "completed", name: "Check orders" });
  await made.pass("2026-11-18T14:01:05.000Z");
  expect(made.starts).toHaveLength(1);
});

it("runs a one-off again at the later time its owner gives it while it runs", async () => {
  const made = await editedDuring({ runAt: LATER });
  await made.pass("2026-11-18T14:00:05.000Z");
  expect(await made.routine()).toMatchObject({ state: "active", runAt: LATER });
  await made.pass("2026-11-18T14:01:05.000Z");
  expect(made.starts).toHaveLength(1);
  await made.pass("2026-11-18T18:00:05.000Z");
  expect(await made.routine()).toMatchObject({ state: "completed" });
  expect(made.starts).toHaveLength(2);
});

it.each([
  [{ name: "Check orders" }, "completed"],
  [{ runAt: LATER }, "active"],
])("finishes a one-off edited with %j while it waited as %s", async (changes, state) => {
  const made = await oneOff(async () => Promise.resolve(), WAITING);
  await made.pass("2026-11-18T14:00:05.000Z");
  await made.edit(changes);
  const [pending] = await made.store.waiting("c1");
  // As the agent does once the last answer is in: the routine as it is now, at its old revision.
  const routine = { ...(await made.routine()), updatedAt: MADE };
  await recordRoutineOutcome(made.store, routine, {
    at: new Date(pending?.at ?? ""),
    requestId: pending?.requestId ?? "",
    result: RAN,
  });
  expect(await made.routine()).toMatchObject({ state, lastRun: { outcome: "ran" } });
});

it("finishes a one-off whose run was recorded just before Dipper stopped", async () => {
  const made = await oneOff(async () => Promise.resolve());
  const run = { at: "2026-11-18T14:00:05.000Z", outcome: "ran" as const, ...ENDED };
  await made.store.addRun("r1", run, `routine:r1:once:${RUN_AT}`);
  await made.pass("2026-11-28T14:00:00.000Z");
  expect(await made.routine()).toMatchObject({ state: "completed", pausedReason: null });
  expect(made.starts).toEqual([]);
});
