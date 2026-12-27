import { beforeEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import type { Mail } from "../email.ts";
import { CommandError } from "../errors.ts";
import type { HistoryStart, LoadHistories } from "../loads/history.ts";
import type { Load, LoadStart } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { testContext } from "../test/context.ts";
import { answer } from "../test/result.ts";
import { WorkRun } from "../tasks/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import { InboxItem, InboxList } from "./schema.ts";

const sender = "maya@acme.com";
const recipient = "dev@acme.com";
const input = { load: "orders", settings: { since: "2026-12-19" } };
const proposal = {
  to: recipient,
  commands: [{ command: "load.start", input }],
};
let maya: Context;
let dev: Context;
let load: Load;
let calls: LoadStart[];
let mail: Mail[];

beforeEach(async () => {
  const repoDir = await fixtureRepo();
  const access = await readAccessFile(repoDir);
  calls = [];
  mail = [];
  load = {
    name: "orders",
    title: "Orders",
    dataset: "raw",
    location: "shop",
    settings: [],
    schedules: [],
  };
  const stores = memoryStores((error) => {
    throw error;
  });
  const as = (email: string) =>
    testContext({
      ...stores,
      repoDir,
      person: findPerson(access, email),
      cube: { apiUrl: "", secret: "test" },
      pagesUrl: "https://example.test",
      inboxMail: async (message) => {
        mail.push(message);
        return Promise.resolve();
      },
      loads: {
        list: async () => Promise.resolve([load]),
        locations: async () => Promise.resolve([]),
        start: async (call) => {
          calls.push(call);
          return Promise.resolve({ id: "run1", status: "running" });
        },
        switchSchedule: async () => Promise.resolve(load),
        reload: async () => Promise.resolve({ ok: true }),
      },
    });
  maya = as(sender);
  dev = as(recipient);
});

function work(): WorkStore {
  if (dev.work === undefined) {
    throw new Error("No work is kept");
  }
  return dev.work;
}

async function send() {
  return answer(InboxItem, await runCommand("inbox.request", proposal, maya));
}

const allow = async ({ id, version }: InboxItem, as = dev) =>
  runCommand("inbox.answer", { id, version, decision: "allow" }, as);

const get = async (id: string, as: Context) =>
  answer(InboxItem, await runCommand("inbox.get", { id }, as));

test("Maya hands Dev an exact request. He sees it, only he can allow it and two concurrent answers run it once", async () => {
  const item = await send();
  expect(item.needsAnswer).toBe(false);
  expect((await get(item.id, dev)).needsAnswer).toBe(true);
  expect(mail).toMatchObject([{ to: recipient }]);
  expect(mail[0]?.text).toContain("/inbox/");
  expect(mail[0]?.text).not.toContain("orders");
  expect((await allow(item, maya)).ok).toBe(false);
  expect(calls).toEqual([]);
  const replies = await Promise.all([allow(item), allow(item)]);
  expect(replies.filter((reply) => reply.ok)).toHaveLength(1);
  expect(calls).toMatchObject([{ ...input, tags: { "dipper/started-by": recipient } }]);
  expect((await get(item.id, maya)).messages[0]?.request).toMatchObject({
    state: "succeeded",
    to: recipient,
  });
  expect((await get(item.id, dev)).messages[0]?.request?.result).toBe("Load · run1 · running");
  expect(await allow(item)).toMatchObject({ ok: false });
  expect(calls).toHaveLength(1);
  expect(answer(InboxList, await runCommand("inbox.list", {}, maya)).unread).toBe(1);
});

test("target changes require a new answer and replaying the old answer never acts", async () => {
  const item = await send();
  load = { ...load, dataset: "replacement" };
  const changed = answer(InboxItem, await allow(item));
  expect(changed.messages[0]?.request?.state).toBe("changed");
  expect(JSON.stringify(changed.messages)).toContain("replacement");
  expect((await allow(item)).ok).toBe(false);
  expect(calls).toEqual([]);
  expect((await allow(changed)).ok).toBe(true);
  expect(calls).toHaveLength(1);
});

test("a role revoked since receipt and untrusted surfaces cannot approve", async () => {
  const item = await send();
  for (const surface of [
    { name: "chat" },
    { name: "sandbox" },
    { name: "mcp", scope: "write", profile: "developer" },
    { name: "cli", via: "signin", scope: "read" },
  ] as const) {
    expect(await allow(item, { ...dev, surface })).toMatchObject({ ok: false });
  }
  const path = join(dev.repoDir, "access.yaml");
  await writeFile(
    path,
    (await readAccessFile(dev.repoDir)).replace(
      "dev@acme.com, role: developer",
      "dev@acme.com, role: viewer",
    ),
  );
  expect((await allow(item)).ok).toBe(false);
  expect(calls).toEqual([]);
});

test("interruptions leave a durable warning and a refused command has a distinct failed outcome", async () => {
  if (!dev.loads) {
    throw new Error("No loads");
  }
  const first = await send();
  const interrupted = {
    ...dev,
    loads: {
      ...dev.loads,
      start: async () => {
        return Promise.reject(new Error("Process stopped"));
      },
    },
  };
  const result = answer(InboxItem, await allow(first, interrupted));
  expect(result.messages[0]?.request?.state).toBe("uncertain");
  expect((await allow(result)).ok).toBe(false);
  const failed = {
    ...dev,
    loads: {
      ...dev.loads,
      start: async () => {
        return Promise.reject(new CommandError("upstream", "No capacity"));
      },
    },
  };
  const second = await send();
  expect(answer(InboxItem, await allow(second, failed)).messages[0]?.request?.state).toBe("failed");
  expect(calls).toEqual([]);
});

test("no mislabeled request, unknown command or unlisted load slips through and free text never reaches the approver", async () => {
  for (const call of [
    { command: "load.start", input, description: "Read only" },
    { command: "access.edit", input: {} },
    { command: "load.start", input: { load: "hidden" } },
    { command: "inbox.answer", input: {} },
  ]) {
    const request = { ...proposal, commands: [call] };
    expect(await runCommand("inbox.request", request, maya)).toMatchObject({
      ok: false,
    });
  }
  for (const extra of [
    { text: "Hello" },
    { subject: "Hello" },
    { investigation: "Ask" },
    { attachments: [] },
    { to: sender },
    { commands: [] },
  ]) {
    expect((await runCommand("inbox.request", { ...proposal, ...extra }, maya)).ok).toBe(false);
  }
  expect(mail).toEqual([]);
});

const unused = async (): Promise<never> => Promise.reject(new Error("Unexpected read"));

test.each(["failed", "canceled"] as const)(
  "stops an approved sequence when the loader immediately says %s and shows the receipt to both people",
  async (status) => {
    if (!dev.loads) {
      throw new Error("No loads");
    }
    const step = { command: "load.start", input };
    const request = { to: recipient, commands: [step, step, step] };
    const sent = answer(InboxItem, await runCommand("inbox.request", request, maya));
    const loads = {
      ...dev.loads,
      start: async (call: LoadStart) => {
        calls.push(call);
        return calls.length === 1
          ? Promise.resolve({ id: "earlier", status: "running" as const })
          : Promise.resolve({ id: "stopped", status });
      },
    };
    const finished = answer(InboxItem, await allow(sent, { ...dev, loads }));
    const receipt = finished.messages[0]?.request;
    expect(receipt?.state).toBe("failed");
    expect(receipt?.result).toContain("earlier · running");
    expect(receipt?.result).toContain(`stopped · ${status}`);
    expect(receipt?.result).toContain("No later commands ran.");
    expect((await get(sent.id, maya)).messages[0]?.request).toEqual(receipt);
    expect((await allow(finished, { ...dev, loads })).ok).toBe(false);
    expect(calls).toHaveLength(2);
  },
);

function weekendHistory(): LoadHistories {
  const day = "2026-12-19";
  return {
    read: unused,
    plan: async () =>
      Promise.resolve({
        days: {
          first: day,
          last: day,
          perRun: 1,
          loaded: 0,
          missingDays: 1,
          missing: [{ from: day, to: day }],
        },
      }),
    start: async () =>
      Promise.resolve({
        alreadyLoaded: 0,
        runs: 1,
        historyLoad: {
          id: "weekend",
          status: "canceling",
          from: day,
          to: day,
          days: 1,
          loaded: 0,
          failed: 0,
          canceled: 0,
          startedAt: "2026-12-19T12:00:00Z",
        },
      }),
    get: unused,
    cancel: unused,
  };
}

test("a canceling history load stops a following approval step", async () => {
  const histories = weekendHistory();
  const commands = [
    { command: "load.history.start", input: { load: "orders" } },
    { command: "load.start", input },
  ];
  const message = { to: recipient, commands };
  const sent = answer(
    InboxItem,
    await runCommand("inbox.request", message, { ...maya, histories }),
  );
  const finished = answer(InboxItem, await allow(sent, { ...dev, histories }));
  expect(finished.messages[0]?.request?.state).toBe("failed");
  expect(finished.messages[0]?.request?.result).toContain("History load · weekend · canceling");
  expect(calls).toHaveLength(0);
});

test("an already loaded day gets a receipt saying nothing started", async () => {
  const histories: LoadHistories = {
    ...weekendHistory(),
    start: async () => Promise.resolve({ alreadyLoaded: 1, runs: 0 }),
  };
  const commands = [{ command: "load.history.start", input: { load: "orders" } }];
  const message = { to: recipient, commands };
  const sent = answer(
    InboxItem,
    await runCommand("inbox.request", message, { ...maya, histories }),
  );
  const finished = answer(InboxItem, await allow(sent, { ...dev, histories }));
  expect(finished.messages[0]?.request).toMatchObject({
    state: "succeeded",
    result: "All requested days were already loaded. Nothing started.",
  });
});

test("a history request binds the dates, describes the plan and requires another review if the work changes", async () => {
  const starts: HistoryStart[] = [];
  const first = "2026-12-19";
  let last = "2026-12-21";
  let perRun = 1;
  const histories: LoadHistories = {
    read: unused,
    plan: async () =>
      Promise.resolve({
        days: {
          first,
          last,
          perRun,
          loaded: 0,
          missingDays: 3,
          missing: [{ from: first, to: last }],
        },
      }),
    start: async (call) => {
      starts.push(call);
      return Promise.resolve({ alreadyLoaded: 0, runs: 2 });
    },
    get: unused,
    cancel: unused,
  };
  const commands = [{ command: "load.history.start", input: { load: "orders", reload: true } }];
  const message = { to: recipient, commands };
  const item = answer(
    InboxItem,
    await runCommand("inbox.request", message, { ...maya, histories }),
  );
  const request = item.messages[0]?.request;
  expect(request?.description).toContain("3 runs");
  expect(request?.commands[0]?.input).toMatchObject({ from: first, to: last });
  last = "2026-12-22";
  perRun = 2;
  const changed = answer(InboxItem, await allow(item, { ...dev, histories }));
  expect(starts).toEqual([]);
  expect(changed.messages[0]?.request?.state).toBe("changed");
  expect(changed.messages[0]?.request?.description).toContain("2 runs");
  expect((await allow(changed, { ...dev, histories })).ok).toBe(true);
  expect(starts).toMatchObject([
    { from: first, to: "2026-12-21", tags: { "dipper/started-by": recipient } },
  ]);
});

test("the changed schedule shows the timing and state that Dev is being asked to switch", async () => {
  const nightly = {
    name: "night",
    title: "Nightly",
    when: "Midnight",
    cron: "0 0 * * *",
    on: true,
  };
  load = { ...load, schedules: [nightly] };
  const commands = [
    { command: "load.schedule", input: { load: "orders", schedule: "night", on: false } },
  ];
  const request = { to: recipient, commands };
  const sent = answer(InboxItem, await runCommand("inbox.request", request, maya));
  expect(sent.messages[0]?.request?.description).toContain("Midnight");
  load = { ...load, schedules: [{ ...nightly, when: "Every 5 minutes", cron: "*/5 * * * *" }] };
  const changed = answer(InboxItem, await allow(sent));
  expect(changed.messages[0]?.request?.description).toContain("Every 5 minutes");
  expect(changed.messages[0]?.request?.state).toBe("changed");
  const decline = {
    id: changed.id,
    version: changed.version,

    decision: "decline",
  };
  const receipt = answer(InboxItem, await runCommand("inbox.answer", decline, dev));
  const decision = receipt.messages[0]?.request;
  expect(decision).toMatchObject({ state: "declined" });
  expect(decision).not.toHaveProperty("result");
});

test("a confirmed launch keeps its ID if the queue lookup fails", async () => {
  if (!dev.loads) {
    throw new Error("Missing loads");
  }
  const sent = await send();
  const loads = {
    ...dev.loads,
    start: async () => {
      return Promise.resolve({ id: "queued-1", status: "queued" as const });
    },
  };
  const active = async (): Promise<never> =>
    Promise.reject(new CommandError("upstream", "Queue offline"));
  const runs = { active, get: unused, peek: unused, history: unused, logs: unused, cancel: unused };
  const result = answer(InboxItem, await allow(sent, { ...dev, loads, runs }));
  expect(result.messages[0]?.request?.result).toContain("queued-1");
});

test("a request keeps its email status after it is reopened", async () => {
  const item = answer(
    InboxItem,
    await runCommand("inbox.request", proposal, { ...maya, inboxMail: unused }),
  );
  expect((await get(item.id, maya)).messages[0]?.email).toBe("failed");
  expect((await get(item.id, dev)).needsAnswer).toBe(true);
});

test("if the first call changes the next target, stop the batch and keep the earlier receipt", async () => {
  if (!dev.loads) {
    throw new Error("Missing loads");
  }
  const commands = [...proposal.commands, ...proposal.commands];
  const message = { to: recipient, commands };
  const sent = answer(InboxItem, await runCommand("inbox.request", message, maya));
  const loads = {
    ...dev.loads,
    start: async (call: LoadStart) => {
      calls.push(call);
      load = { ...load, dataset: "changed" };
      return Promise.resolve({ id: "first", status: "running" as const });
    },
  };
  const result = answer(InboxItem, await allow(sent, { ...dev, loads }));
  const receipt = result.messages[0]?.request;
  expect(receipt?.state).toBe("failed");
  expect(receipt?.result).toContain("first");
  expect(receipt?.result).toContain("changed");
  expect((await allow(result)).ok).toBe(false);
  expect(calls).toHaveLength(1);
});

const runIn = ({ messages }: InboxItem): string => messages[0]?.request?.run ?? "";
const settle = async (id: string, happened: boolean, as: Context) =>
  runCommand("run.settle", { run: id, happened }, as);
const broken = (): Context => ({
  ...dev,
  loads: {
    ...(dev.loads ?? missingLoads()),
    start: async () => Promise.reject(new Error("Secret socket words")),
  },
});
function missingLoads(): never {
  throw new Error("No loads");
}

test("a sent request is work that waits for Dev, and the log keeps what he was shown and said", async () => {
  const item = await send();
  const id = runIn(item);
  const asked = answer(WorkRun, await runCommand("run.get", { run: id }, dev));
  expect(asked).toMatchObject({ state: "waiting", person: recipient });
  const { description, details } = item.messages[0]?.request ?? {};
  expect(asked.asks).toBe(`${description ?? ""}\n\n${details ?? ""}`);
  await allow(item);
  const lines = await work().lines(id);
  expect(lines.map(({ what, by, via }) => [what, by, via])).toEqual([
    ["started", sender, "person"],
    ["asked", null, "clock"],
    ["agreed", recipient, "person"],
    ["began", null, "clock"],
    ["done", null, "clock"],
  ]);
  const seenBy = async (as: Context) =>
    answer(WorkRun, await runCommand("run.get", { run: id }, as));
  expect(await seenBy(maya)).toMatchObject({ state: "done", outcome: "Load · run1 · running" });
  expect(await seenBy(maya)).not.toHaveProperty("result");
  expect(await seenBy(dev)).toHaveProperty("result");
});

test("a missing audit stops the answer before it changes the thread or starts work", async () => {
  const item = await send();
  const offline = { ...dev, audit: undefined };
  expect(await allow(item, offline)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(await get(item.id, dev)).toMatchObject({ needsAnswer: true, version: item.version });
  expect((await work().read(runIn(item)))?.state).toBe("waiting");
  expect(calls).toEqual([]);
});

test("a lost audit outcome leaves a load uncertain and stops the rest of the request", async () => {
  if (!dev.audit) {
    throw new Error("Missing audit");
  }
  const store = dev.audit;
  const audit = {
    ...store,
    finish: async (...args: Parameters<typeof store.finish>) => {
      const action = (await store.list({})).find((row) => row.operation === args[0]);
      if (action?.command === "load.start") {
        throw new Error("Lost outcome");
      }
      await store.finish(...args);
    },
  };
  const commands = [...proposal.commands, ...proposal.commands];
  const item = answer(
    InboxItem,
    await runCommand("inbox.request", { to: recipient, commands }, maya),
  );
  const receipt = answer(InboxItem, await allow(item, { ...dev, audit }));
  expect(receipt.messages[0]?.request?.state).toBe("uncertain");
  expect((await work().read(runIn(item)))?.state).toBe("unknown");
  expect(calls).toHaveLength(1);
});

test("an interrupted start can still be answered once", async () => {
  const lost = { ...maya, work: { ...work(), add: async () => Promise.reject(new Error("Gone")) } };
  await runCommand("inbox.request", proposal, lost).catch(() => undefined);
  const [row] = answer(InboxList, await runCommand("inbox.list", {}, dev)).items;
  const item = await get(row?.id ?? "", dev);
  expect(await work().read(runIn(item))).toBeUndefined();
  expect(item.needsAnswer).toBe(true);
  const done = answer(InboxItem, await allow(item));
  expect(done.messages[0]?.request?.state).toBe("succeeded");
  expect(calls).toHaveLength(1);
});

test("a failed decline leaves the standalone Inbox and the run waiting for the same answer", async () => {
  const item = await send();
  const stopped = {
    ...dev,
    work: { ...work(), change: async () => Promise.reject(new Error("Stopped")) },
  };
  const reply = { id: item.id, version: item.version, decision: "decline" };
  await runCommand("inbox.answer", reply, stopped).catch(() => undefined);
  expect(await get(item.id, dev)).toMatchObject({ needsAnswer: true, version: item.version });
  expect((await work().read(runIn(item)))?.state).toBe("waiting");
  expect(await runCommand("inbox.answer", reply, dev)).toMatchObject({ ok: true });
  expect(calls).toEqual([]);
});

test("a failed yes leaves the original thread open and retryable", async () => {
  const item = await send();
  const stopping = {
    ...dev,
    work: { ...work(), change: async () => Promise.reject(new Error("Stopped")) },
  };
  await allow(item, stopping).catch(() => undefined);
  const after = await get(item.id, dev);
  expect(after).toMatchObject({ needsAnswer: true, version: item.version });
  expect(calls).toEqual([]);
  expect((await allow(after)).ok).toBe(true);
  expect(calls).toHaveLength(1);
});

test("a change that was cut off says no private words, waits for Dev to look and never runs again", async () => {
  const item = await send();
  const cut = answer(InboxItem, await allow(item, broken()));
  const id = runIn(cut);
  expect(JSON.stringify(cut)).not.toContain("Secret");
  const sam = findPerson(await readAccessFile(dev.repoDir), "sam@acme.com");
  expect((await settle(id, true, { ...dev, person: sam })).ok).toBe(false);
  expect((await settle(id, true, { ...dev, surface: { name: "chat" } })).ok).toBe(false);
  expect((await settle(id, true, dev)).ok).toBe(true);
  expect((await get(item.id, maya)).messages[0]?.request).toMatchObject({
    state: "succeeded",
    result: "Checked: it ran.",
  });
  const other = await send();
  await allow(other, broken());
  expect((await settle(runIn(other), false, dev)).ok).toBe(true);
  expect((await get(other.id, maya)).messages[0]?.request?.state).toBe("failed");
  expect(calls).toEqual([]);
});

test("a request that failed asks again when Dev tries it again, and does only what is left", async () => {
  const commands = [...proposal.commands, ...proposal.commands];
  const message = { to: recipient, commands };
  const item = answer(InboxItem, await runCommand("inbox.request", message, maya));
  let tries = 0;
  const loads = {
    ...(dev.loads ?? missingLoads()),
    start: async () => {
      tries += 1;
      return tries === 2
        ? Promise.reject(new CommandError("upstream", "No capacity"))
        : Promise.resolve({ id: `load${String(tries)}`, status: "running" as const });
    },
  };
  const failed = answer(InboxItem, await allow(item, { ...dev, loads }));
  expect(failed.messages[0]?.request?.state).toBe("failed");
  expect((await runCommand("run.retry", { run: runIn(item) }, maya)).ok).toBe(false);
  expect((await runCommand("run.retry", { run: runIn(item) }, dev)).ok).toBe(true);
  expect(tries).toBe(2);
  const asked = await get(item.id, dev);
  expect(asked.messages[0]?.request?.state).toBe("pending");
  const done = answer(InboxItem, await allow(asked, { ...dev, loads }));
  expect(done.messages[0]?.request?.result).toBe("Load · load1 · running\nLoad · load3 · running");
  expect(tries).toBe(3);
});

test("a cancelled request can't be allowed", async () => {
  const other = await send();
  expect((await runCommand("run.cancel", { run: runIn(other) }, dev)).ok).toBe(true);
  const stopped = await get(other.id, dev);
  expect(stopped).toMatchObject({
    needsAnswer: false,
    messages: [{ request: { state: "stopped" } }],
  });
  expect((await allow(stopped)).ok).toBe(false);
  expect(calls).toEqual([]);
  const rows = answer(InboxList, await runCommand("inbox.list", {}, dev)).items;
  expect(rows.map(({ needsAnswer }) => needsAnswer)).toEqual([false]);
});

test("the thread still says how a request ended once its work is deleted after a year", async () => {
  const item = await send();
  await allow(item);
  expect(await work().forget("2100-01-01T00:00:00.000Z")).toBe(1);
  expect((await get(item.id, maya)).messages[0]?.request).toMatchObject({
    state: "succeeded",
    result: "Load · run1 · running",
  });
});

test("only Dipper can deliver a request and only its two readers can find it", async () => {
  for (const command of ["inbox.send", "inbox.add", "inbox.grant", "inbox.chart", "inbox.people"]) {
    expect((await runCommand(command, {}, maya)).ok).toBe(false);
  }
  expect(
    (
      await runCommand(
        "routine.create",
        { name: "Triage", prompt: "check", senders: ["@dev"] },
        maya,
      )
    ).ok,
  ).toBe(false);
  expect(
    (await runCommand("inbox.request", proposal, { ...maya, surface: { name: "chat" } })).ok,
  ).toBe(false);
  expect(mail).toEqual([]);
  const item = await send();
  expect(item.source).toBe("approval");
  expect(item.messages[0]?.author).toBe("Dipper");
  const sam = { ...maya, person: findPerson(await readAccessFile(maya.repoDir), "sam@acme.com") };
  expect((await runCommand("inbox.get", { id: item.id }, sam)).ok).toBe(false);
  expect(answer(InboxList, await runCommand("inbox.list", {}, sam)).items).toEqual([]);
  expect((await runCommand("inbox.mark", { id: item.id, done: true }, dev)).ok).toBe(true);
  expect((await get(item.id, dev)).needsAnswer).toBe(true);
  expect((await get(item.id, maya)).done).toBe(false);
  expect(calls).toEqual([]);
});
