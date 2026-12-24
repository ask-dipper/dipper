import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { clientRepo } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";
import type { RoutineRunOptions } from "../routines/runner.ts";
import { runDueRoutines } from "../routines/scheduler.ts";
import { RoutineView } from "../routines/schema.ts";
import { memoryStores } from "../stores.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { InboxItem } from "./schema.ts";

const fake = salesCube();
async function setup() {
  const repo = await clientRepo(false);
  const report = (error: unknown) => {
    throw error;
  };
  const stores = memoryStores(report);
  const as = (email: string): Context => ({ ...fake.as(`${email}@acme.com`, repo), ...stores });
  const maya = as("maya"),
    sam = as("sam"),
    omar = as("omar");
  const calls: RoutineRunOptions[] = [];
  const pass = async () =>
    runDueRoutines({
      store: stores.routines,
      report,
      contextOf: async () => Promise.resolve(maya),
      settings: async () => Promise.resolve({ timezone: maya.timezone }),
      now: maya.now,
      runner: {
        createConversation: async () => Promise.resolve("chat"),
        hasConversation: async () => Promise.resolve(true),
        start: async (routine, options) => {
          expect(routine.owner).toBe("maya@acme.com");
          calls.push(options);
          return Promise.resolve({
            conversation: "owned",
            settled: Promise.resolve({
              outcome: "ran" as const,
              conversation: "owned",
              costUsd: 0.02,
              summary: "Checked",
              error: null,
            }),
          });
        },
      },
    });
  const create = async () =>
    answer(
      RoutineView,
      await runCommand(
        "routine.create",
        { name: "Triage", prompt: "Check the order", senders: ["@sam"] },
        maya,
      ),
    );
  const send = async (from: Context, text: string) =>
    answer(
      InboxItem,
      await runCommand("inbox.send", { to: ["@maya"], text, subject: "Missing order" }, from),
    );
  return { as, maya, sam, omar, create, send, pass, calls, stores };
}

it("only messages arriving from chosen senders start a run, in order, once, with the source message", async () => {
  const { maya, sam, omar, send, create, pass, calls, stores } = await setup();
  await send(sam, "before");
  const routine = await create();
  expect(routine).toMatchObject({
    senders: ["sam@acme.com"],
    nextRunAt: null,
    state: "active",
    kind: "recurring",
  });
  await send(omar, "not selected");
  expect(await pass()).toBe(0);
  const original = await send(sam, "first");
  await send(sam, "second");
  expect([await pass(), await pass(), await pass()]).toEqual([1, 1, 0]);
  expect(calls.map((call) => call.trigger?.text)).toEqual(["first", "second"]);
  expect(calls[0]?.trigger).toMatchObject({
    sender: "sam@acme.com",
    thread: original.id,
    message: original.messages[0]?.id,
    subject: "Missing order",
  });
  expect((await stores.routines.get(routine.id))?.spendUsd).toBeCloseTo(0.04);
  await send(sam, "no longer selected");
  expect(
    await runCommand("routine.update", { id: routine.id, senders: ["@omar"] }, maya),
  ).toMatchObject({ ok: true });
  expect(await pass()).toBe(0);
  await send(omar, "now selected");
  expect(await pass()).toBe(1);
});

it("a routine's messages, deleted messages and arrivals while paused cannot start a run", async () => {
  const { maya, sam, send, pass, create } = await setup();
  const { id } = await create();
  const auto = await send({ ...sam, origin: { conversation: "xyz", routine: "other" } }, "no loop");
  expect(auto.messages[0]?.routine).toBe("other");
  const gone = await send(sam, "removed");
  expect(
    await runCommand("inbox.remove", { id: gone.id, version: gone.version, confirm: true }, sam),
  ).toMatchObject({ ok: true });
  await runCommand("routine.pause", { id }, maya);
  await send(sam, "paused");
  await runCommand("routine.resume", { id }, maya);
  expect([await pass(), await pass(), await pass()]).toEqual([0, 0, 0]);
});

it("message triggers require real coworkers and cannot be combined with a one-off", async () => {
  const { maya } = await setup();
  for (const timing of [
    { senders: ["@maya"] },
    { senders: ["@ghost"] },
    { senders: [] },
    { senders: ["@sam"], runAt: "2099-01-01T00:00:00Z" },
  ]) {
    expect(
      await runCommand(
        "routine.create",
        { name: "Triage", prompt: "Check the order", ...timing },
        maya,
      ),
    ).toMatchObject({ ok: false });
  }
});

it("dropping a sender or switching to a schedule retires pending messages immediately", async () => {
  const { create, maya, sam, omar, send, calls, pass } = await setup();
  const { id } = await create();
  for (const text of ["waiting", "another", "third"]) {
    await send(sam, text);
  }
  const update = async (patch: object) =>
    answer(RoutineView, await runCommand("routine.update", { id, ...patch }, maya));
  await update({ senders: ["@omar"] });
  await send(omar, "next");
  expect(await pass()).toBe(1);
  await send(omar, "before the schedule");
  await update({ schedule: "0 9 * * 1" });
  await update({ senders: ["@omar"] });
  expect(await pass()).toBe(0);
  expect(calls.map((c) => c.trigger?.text)).toEqual(["next"]);
});
