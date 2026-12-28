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
const databases = testDatabases(name);
const url = databases.urlOf(name);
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

/** The log holds one yes, and the load it let go ahead names it. */
async function approvedOnce({ audit }: Pick<Context, "audit">): Promise<void> {
  const actions = (await audit?.list({})) ?? [];
  expect(actions.filter(({ command }) => command.endsWith(".answer"))).toMatchObject([
    { command: "run.answer", surface: "work", person: recipient, outcome: "done" },
  ]);
  // The change names the yes that let it go ahead.
  const yes = actions.find(({ command }) => command === "run.answer");
  expect(actions.filter(({ command }) => command === "load.start")).toMatchObject([
    { surface: "cli", person: recipient, outcome: "done", approval: yes?.operation },
  ]);
  const [entry] = (await audit?.entries([yes?.run ?? ""])) ?? [];
  expect(entry).toMatchObject({ person: recipient, by: sender, approvedBy: recipient });
}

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
  await approvedOnce(dev);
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

function workOf(item: InboxItem): string {
  const run = item.messages[0]?.request?.run;
  if (run === undefined) {
    throw new Error("The request has no work key");
  }
  return run;
}

async function deliveredRequest({ inbox }: Awaited<ReturnType<typeof open>>): Promise<InboxItem> {
  const row = (await inbox.list(recipient)).find((each) => each.needsAnswer);
  const pending = row && (await inbox.get(recipient, row.id));
  if (!pending) {
    throw new Error("Expected a delivered request");
  }
  return pending;
}

const decline = async (as: Context, { id, version }: InboxItem) =>
  runCommand("inbox.answer", { id, version, decision: "decline" }, as);

it("keeps both the thread and the work open when the decision log fails", async () => {
  const runner = orders(async () => Promise.reject(new Error("Must not start")));
  const maya = await open(sender, runner);
  const dev = await open(recipient, runner);
  const item = await request(maya);
  const sql = databases.connect(name);
  // Refuse only new decisions. The thread, work and the rest of the database are writable.
  await sql.query(
    "ALTER TABLE action_log ADD CONSTRAINT offline CHECK (what NOT IN ('agreed','declined')) NOT VALID",
  );
  try {
    for (const decide of [decline, allow]) {
      await decide(dev, item).catch(() => undefined);
      expect(await dev.inbox.get(recipient, item.id)).toMatchObject({
        needsAnswer: true,
        version: item.version,
      });
      expect((await dev.work.read(workOf(item)))?.state).toBe("waiting");
    }
  } finally {
    await sql.query("ALTER TABLE action_log DROP CONSTRAINT offline");
  }
  expect(await decline(dev, item)).toMatchObject({ ok: true });
});

it("audits a decline even when delivery was interrupted before the work started", async () => {
  const runner = orders(async () => Promise.reject(new Error("Must not start")));
  const maya = await open(sender, runner);
  const dev = await open(recipient, runner);
  const sql = databases.connect(name);
  await sql.query(
    "ALTER TABLE action_log ADD CONSTRAINT stopped CHECK (what <> 'started') NOT VALID",
  );
  try {
    await request(maya).catch(() => undefined);
  } finally {
    await sql.query("ALTER TABLE action_log DROP CONSTRAINT stopped");
  }
  const pending = await deliveredRequest(dev);
  expect(await dev.work.read(workOf(pending))).toBeUndefined();
  const reviewing = {
    ...dev,
    loads: {
      ...runner,
      list: async () => {
        expect(await decline(dev, pending)).toMatchObject({ ok: true });
        return runner.list();
      },
    },
  };
  const broken = { ...dev, audit: undefined };
  expect(await decline(broken, pending)).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(await allow(reviewing, pending)).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(await dev.work.read(workOf(pending))).toBeUndefined();
  expect(
    (await dev.audit?.list({}))?.filter(({ command }) => command === "inbox.answer"),
  ).toMatchObject([{ person: recipient, outcome: "done" }]);
});

it("a decline during delivery cannot leave the work waiting for another answer", async () => {
  const runner = orders(async () => Promise.reject(new Error("Must not start")));
  const maya = await open(sender, runner);
  const dev = await open(recipient, runner);
  const origins = {
    ...maya.origins,
    save: async () => {
      // Delivery is visible, but the sender has not started the work yet.
      const pending = await deliveredRequest(dev);
      expect(await decline(dev, pending)).toMatchObject({ ok: true });
    },
  };
  const item = await request({ ...maya, origins });
  expect(item.messages[0]?.request?.state).toBe("declined");
  expect(await dev.work.read(workOf(item))).toBeUndefined();
});

it("a thread conflict cannot commit a decline behind the approver's back", async () => {
  const runner = orders(async () => Promise.resolve({ id: "run1", status: "running" }));
  const maya = await open(sender, runner);
  const dev = await open(recipient, runner);
  const item = await request(maya);
  const { id } = item;
  const sql = databases.connect(name);
  await sql.query(
    `ALTER TABLE inbox_thread ADD CONSTRAINT frozen CHECK (version <= ${String(item.version)}) NOT VALID`,
  );
  try {
    await decline(dev, item).catch(() => undefined);
    const run = workOf(item);
    expect((await dev.work.read(run))?.state).toBe("waiting");
    expect((await dev.work.lines(run)).some(({ what }) => what === "declined")).toBe(false);
  } finally {
    await sql.query("ALTER TABLE inbox_thread DROP CONSTRAINT frozen");
  }
  const second = await open(recipient, runner);
  const replies = await Promise.all([allow(dev, item), decline(second, item)]);
  expect(replies.filter(({ ok }) => ok)).toHaveLength(1);
  const decision = replies[0].ok ? "succeeded" : "declined";
  expect(await runCommand("inbox.get", { id }, maya)).toMatchObject({
    result: { messages: [{ request: { state: decision } }] },
  });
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
  await routineNotice(second.routines, routine, { ...REPORTED, at: older?.at ?? "" }, "old");
  expect(await first.inbox.get(recipient, newest.id)).toEqual(newest);
});
