// Exercise actual transaction boundaries across separately opened servers. Only Dagster
// and the model are doubles. Access, Postgres, Cube and the commands are Acme's.
import { expect, it, onTestFinished } from "bun:test";
import type { QuickWriter } from "../ai-calls/quick-writer.ts";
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
import { InboxPermission } from "./content.ts";
import { renameInMessage } from "./rename.ts";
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
  const body = { to: [recipient], text: "Missing orders", request: { to: recipient, commands } };
  return answer(InboxItem, await runCommand("inbox.send", body, maya));
}

const allow = async (as: Context, { id, version, messages }: InboxItem) =>
  runCommand("inbox.answer", { id, version, message: messages[0]?.id, decision: "allow" }, as);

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

it("persists scoped grants and queues only a selected sender, with no orphan after deletion", async () => {
  const maya = await open(sender);
  const dev = await open(recipient);
  const sam = await open("sam@acme.com");
  const routine = answer(
    RoutineView,
    await runCommand(
      "routine.create",
      { name: "Triage", prompt: "Read the order", senders: ["@maya"] },
      dev,
    ),
  );
  expect((await maya.routines.get(routine.id))?.senders).toEqual([sender]);
  const grant = answer(
    InboxPermission,
    await runCommand("inbox.grant", { people: ["@maya"], routine: routine.id }, dev),
  );
  expect(await maya.inbox.permissions(recipient)).toContainEqual(grant);
  await dev.inbox.revoke(recipient, grant.id);
  expect(await maya.inbox.permissions(recipient)).not.toContainEqual(grant);
  const note = { text: "Order check", to: ["@dev"] };
  answer(InboxItem, await runCommand("inbox.send", note, sam));
  expect(await dev.inbox.next(routine.id)).toBeUndefined();
  const sent = answer(InboxItem, await runCommand("inbox.send", note, maya));
  expect(await dev.inbox.next(routine.id)).toMatchObject({
    thread: sent.id,
    message: sent.messages[0]?.id,
    routine: routine.id,
  });
  expect(await dev.inbox.linkDiscussion(recipient, sent.id, undefined, "dev-private")).toBe(true);
  expect(await maya.inbox.discussion(sender, sent.id)).toBeUndefined();
  expect(await maya.inbox.discussion(recipient, sent.id)).toBe("dev-private");
  expect(await dev.inbox.linkDiscussion(recipient, sent.id, undefined, "second")).toBe(false);
  expect(await maya.inbox.remove(sender, sent.id, sent.version)).toBe(true);
  expect(await dev.inbox.discussion(recipient, sent.id)).toBeUndefined();
  expect(await dev.inbox.get(recipient, sent.id)).toBeUndefined();
  expect(await dev.inbox.next(routine.id)).toBeUndefined();
});

it("reruns a chart on its saved day as each reader, and withholds the same restricted data from a group", async () => {
  const maya = await open(sender);
  const sam = await open("sam@acme.com");
  const measure = "margins.cost_of_goods_sold";
  const chart = {
    kind: "chart",
    title: "Costs",
    measure,
    date: "margins.happened_at",
    granularity: "day",
    from: "2025-03-01",
    to: "2025-03-01",
  };
  const body = { to: ["@dev", "@sam"], text: "Check the attached chart", attachments: [chart] };
  const sent = answer(InboxItem, await runCommand("inbox.send", body, maya));
  const target = { id: sent.id, message: sent.messages[0]?.id, attachment: 0 };
  expect(await runCommand("inbox.chart", target, maya)).toMatchObject({
    ok: true,
    result: { rows: [{ [measure]: 204.6 }] },
  });
  expect((await runCommand("inbox.chart", target, sam)).ok).toBe(false);
  const seen: string[] = [];
  const ask = async (metric: string) => {
    const value = { reply: { kind: "query", query: { measures: [metric] } } };
    const usage = {
      inputTokens: 18,
      outputTokens: 9,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.01,
    };
    const quickWriter: QuickWriter = {
      model: "faux/one",
      ask: async ({ data }) => {
        seen.push(data);
        return Promise.resolve({ value, usage, hostKey: false });
      },
    };
    const question = { id: sent.id, to: body.to, text: "@Dipper what was the total?" };
    const reply = answer(
      InboxItem,
      await runCommand("inbox.send", question, { ...maya, quickWriter }),
    );
    return reply.messages.at(-1)?.text;
  };
  expect(await ask(measure)).toContain("everyone");
  expect(await ask("sales.net_revenue")).toMatch(/Revenue.*[0-9]/i);
  expect(seen).toHaveLength(2);
  expect(seen.join("")).not.toContain(measure);
  // A rename in the model reaches the chart where it is stored, and the thread is otherwise as it was.
  const before = await maya.inbox.get(sender, sent.id);
  const swap = (text: string) => text.replace(measure, "margins.cost");
  expect(await maya.inbox.rewrite((message) => renameInMessage(message, swap))).toBe(1);
  const after = await sam.inbox.get("sam@acme.com", sent.id);
  expect(after?.version).toBe(before?.version);
  expect(after?.messages[0]).toMatchObject({
    text: body.text,
    attachments: [{ ...chart, measure: "margins.cost" }],
  });
});

it("changing a routine's senders keeps only matching arrivals and a timed schedule clears the queue", async () => {
  const dev = await open(recipient);
  const maya = await open(sender);
  const sam = await open("sam@acme.com");
  const initial = { name: "Incoming orders", prompt: "Summarize", senders: ["@maya", "@sam"] };
  const { id } = answer(RoutineView, await runCommand("routine.create", initial, dev));
  const note = { to: ["@dev"], text: "Order update" };
  answer(InboxItem, await runCommand("inbox.send", note, maya));
  const kept = answer(InboxItem, await runCommand("inbox.send", note, sam));
  answer(RoutineView, await runCommand("routine.update", { id, senders: ["@sam"] }, dev));
  expect(await maya.inbox.next(id)).toMatchObject({ thread: kept.id });
  answer(RoutineView, await runCommand("routine.update", { id, schedule: "0 9 * * 1" }, dev));
  expect(await dev.inbox.next(id)).toBeUndefined();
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
