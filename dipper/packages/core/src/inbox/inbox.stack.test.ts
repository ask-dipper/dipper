// Exercise actual transaction boundaries across separately opened servers. Only Dagster
// and the model are doubles. Access, Postgres, Cube and the commands are Acme's.
import { expect, it, onTestFinished } from "bun:test";
import type { QuickWriter } from "../ai-calls/quick-writer.ts";
import type { Context } from "../command.ts";
import { contextFor } from "../context.ts";
import type { Load, LoadRunner, LoadStart } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { RoutineView } from "../routines/schema.ts";
import { recordRoutineOutcome } from "../routines/validate.ts";
import type { RoutineTurnResult } from "../routines/runner.ts";
import type { InboxStore } from "./store.ts";
import { postgresStores } from "../stores.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { answer } from "../test/result.ts";
import { stackConfig } from "../test/stack.ts";
import { InboxPermission } from "./content.ts";
import { InboxItem } from "./schema.ts";

const name = "dipper_inbox_test";
const url = testDatabases(name).urlOf(name);
const sender = "maya@acme.com";
const recipient = "dev@acme.com";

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

it("late questions and reports cannot replace later outcomes, even on two connections at the same instant", async () => {
  const first = await open(recipient);
  const second = await open(recipient);
  const options = { name: "Verify orders", prompt: "Investigate", senders: ["@maya"] };
  const { id } = answer(RoutineView, await runCommand("routine.create", options, first));
  const routine = await first.routines.get(id);
  if (!routine) {
    throw new Error("Expected a saved routine");
  }
  const thread = `routine-${id}`;
  const at = first.now();
  const record = async (
    requestId: string,
    result: RoutineTurnResult,
    inbox: InboxStore = first.inbox,
  ) => recordRoutineOutcome({ ...first.routines, inbox }, routine, { at, requestId, result });
  const base = { conversation: "orders", error: null, costUsd: 0 };
  const question = (questionId?: string): RoutineTurnResult => ({
    ...base,
    outcome: "waiting",
    summary: null,
    ...(questionId !== undefined ? { questionId } : {}),
    continuation: {
      beforeCost: 0,
      delivery: "always",
      updatedAt: routine.updatedAt,
      timezone: first.timezone,
    },
  });
  const report = { ...base, outcome: "ran", summary: "Orders received" } as const;
  const delay = (beforeWrite: () => Promise<void>): InboxStore => ({
    ...first.inbox,
    save: async (...write) => {
      await beforeWrite();
      return first.inbox.save(...write);
    },
  });

  await record(
    "a",
    question("one"),
    delay(async () => record("a", report, second.inbox)),
  );
  expect(await first.inbox.get(recipient, thread)).toMatchObject({
    needsAnswer: false,
    messages: [{ id: "a", text: report.summary }],
  });
  await record("b", question("two"));
  await first.inbox.mark(recipient, { id: thread, done: true });
  await record("b", question("three"), second.inbox);
  expect(await first.inbox.get(recipient, thread)).toMatchObject({
    needsAnswer: true,
    done: false,
    unread: true,
    messages: [{ id: "b", questionId: "three" }],
  });
  await record(
    "b",
    report,
    delay(async () => record("c", question("four"), second.inbox)),
  );
  expect(await first.inbox.get(recipient, thread)).toMatchObject({
    needsAnswer: true,
    done: false,
    unread: true,
    messages: [{ id: "c", questionId: "four" }],
  });
  expect(await second.routines.runs(id, { limit: 10 })).toHaveLength(3);
  // A slow acknowledgement for one approval cannot retire the next question of that run.
  await record("c", question(), {
    ...first.inbox,
    get: async (...args) => {
      await record("c", question("new"), second.inbox);
      return first.inbox.get(...args);
    },
  });
  expect(await first.inbox.get(recipient, thread)).toMatchObject({
    needsAnswer: true,
    messages: [{ id: "c", questionId: "new" }],
  });
  await record("c", question());
  expect(await first.inbox.get(recipient, thread)).toMatchObject({
    needsAnswer: false,
    done: true,
  });
  expect(await second.routines.waiting("orders")).toHaveLength(1);
  await record("c", { ...report, outcome: "quiet" });
  const retired = await second.inbox.get(recipient, thread);
  expect(retired).toMatchObject({ done: true, needsAnswer: false });
  await record(
    "d",
    question("five"),
    delay(async () => record("d", { ...report, outcome: "quiet" }, second.inbox)),
  );
  expect(await first.inbox.get(recipient, thread)).toEqual(retired);
});
