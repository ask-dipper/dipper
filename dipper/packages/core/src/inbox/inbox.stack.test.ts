// Exercise actual transaction boundaries across separately opened servers. Only Dagster
// and the model are doubles. Access, Postgres, Cube and the commands are Acme's.
import { expect, it, onTestFinished } from "bun:test";
import type { Context } from "../command.ts";
import { contextFor } from "../context.ts";
import type { Load, LoadRunner, LoadStart } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { RoutineView, type RoutineRun } from "../routines/schema.ts";
import { routineNotice } from "../routines/notice.ts";
import { postgresStores } from "../stores.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { answer } from "../test/result.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import { stackConfig } from "../test/stack.ts";
import { InboxItem } from "./schema.ts";

const name = "dipper_inbox_test";
const url = testDatabases(name).urlOf(name);
const sender = "maya@acme.com";
const recipient = "dev@acme.com";

const REPORTED: Omit<RoutineRun, "at"> = {
  ...{ outcome: "ran", summary: "Late", error: null },
  ...{ conversation: "chat", costUsd: 0 },
};

async function open(email: string, loads?: LoadRunner) {
  const stores = await postgresStores(url, fail, { makeTables: true });
  onTestFinished(stores.close);
  const ctx = await contextFor(stackConfig, email, { name: "cli", via: "process", scope: "write" });
  return { ...ctx, ...stores, ...(loads ? { loads } : {}) };
}

function orders(start: LoadRunner["start"]): LoadRunner {
  const load: Load = {
    name: "orders",
    title: "Orders",
    dataset: "raw",
    location: "shop",
    settings: [],
    schedules: [],
  };
  return {
    list: async () => Promise.resolve([load]),
    locations: async () => Promise.resolve([]),
    start,
    switchSchedule: async () => Promise.resolve(load),
    reload: async () => Promise.resolve({ ok: true }),
  };
}

async function request(maya: Context) {
  const commands = [{ command: "load.start", input: { load: "orders" } }];
  const body = { to: recipient, commands };
  return answer(InboxItem, await runCommand("inbox.request", body, maya));
}

const allow = async (as: Context, { id, version }: InboxItem) =>
  runCommand("inbox.answer", { id, version, decision: "allow" }, as);

it("two processes racing for Dev's approval execute one exact load and share the same receipt", async () => {
  const calls: LoadStart[] = [];
  const runner = orders(async (start) => {
    calls.push(start);
    return Promise.resolve({ id: "run1", status: "running" });
  });
  const maya = await open(sender, runner);
  const dev = await open(recipient, runner);
  const second = await open(recipient, runner);
  const item = await request(maya);
  expect(await dev.inbox.get(recipient, item.id)).toMatchObject({
    unread: true,
    needsAnswer: true,
  });
  expect(await dev.inbox.mark(recipient, { id: item.id, done: true })).toBe(true);
  expect(await second.inbox.get(recipient, item.id)).toMatchObject({ unread: false, done: true });
  expect((await maya.inbox.get(sender, item.id))?.done).toBe(false);
  const answers = await Promise.all([allow(dev, item), allow(second, item)]);
  expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
  expect(calls).toMatchObject([{ load: "orders", tags: { "dipper/started-by": recipient } }]);
  const seenBy = async (as: Context) =>
    answer(InboxItem, await runCommand("inbox.get", { id: item.id }, as));
  const receipt = await seenBy(maya);
  expect(receipt.messages[0]?.request?.state).toBe("succeeded");
  expect(receipt.messages).toEqual((await seenBy(second)).messages);
  expect(await maya.inbox.mark(sender, { id: item.id, version: item.version, done: true })).toBe(
    false,
  );
  expect((await maya.inbox.list(sender)).find((row) => row.id === item.id)?.unread).toBe(true);
});

it("a restart after committing approval and losing the run response never retries", async () => {
  let calls = 0;
  const runner = orders(async () => {
    calls++;
    return Promise.reject(new Error("Lost run response"));
  });
  const maya = await open(sender, runner);
  const dev = await open(recipient, runner);
  const item = await request(maya);
  // Simulate the process disappearing before it can write a final receipt.
  const dying = {
    ...dev,
    inbox: {
      ...dev.inbox,
      save: async (...args: Parameters<typeof dev.inbox.save>) => {
        if (calls > 0) {
          throw new Error("Interrupted");
        }
        return dev.inbox.save(...args);
      },
    },
  };
  await allow(dying, item).catch(() => undefined);
  const reopened = await open(recipient, runner);
  const after = answer(InboxItem, await runCommand("inbox.get", { id: item.id }, reopened));
  expect(after.messages[0]?.request?.state).toBe("uncertain");
  expect((await allow(reopened, after)).ok).toBe(false);
  expect(calls).toBe(1);
});

it("two servers that look at the same minute start a routine once, and an older report can't replace a newer one", async () => {
  const first = await open(recipient);
  const second = await open(recipient);
  const { id } = answer(
    RoutineView,
    await runCommand(
      "routine.create",
      { name: "Verify orders", prompt: "Investigate", schedule: "0 * * * *" },
      first,
    ),
  );
  let hours = 1;
  const at = (as: Context): Context => ({
    ...as,
    now: () => new Date(first.now().getTime() + hours * 3_600_000),
  });
  const turns = new Set<string>();
  const runner = fakeRunner();
  const counted = {
    ...runner,
    start: async (...asked: Parameters<typeof runner.start>) => {
      if (asked[0].id === id) {
        turns.add(asked[1].requestId);
      }
      return runner.start(...asked);
    },
  };
  const both = async () =>
    Promise.all([first, second].map(async (as) => dueRoutines(at(as), counted)));
  await both();
  expect(turns.size).toBe(1);
  hours = 3;
  await both();
  expect(turns.size).toBe(2);
  expect(await second.routines.runs(id, { limit: 10 })).toHaveLength(2);
  const routine = await first.routines.get(id);
  const newest = await first.inbox.get(recipient, `routine-${id}`);
  if (routine === undefined || newest === undefined) {
    throw new Error("Expected a routine that reported");
  }
  expect(newest.messages).toMatchObject([{ text: "Checked", question: false }]);
  const [, older] = await first.routines.runs(id, { limit: 2 });
  expect(older).toBeDefined();
  await routineNotice(second.inbox, routine, { ...REPORTED, at: older?.at ?? "" }, "old");
  expect(await first.inbox.get(recipient, newest.id)).toEqual(newest);
});
