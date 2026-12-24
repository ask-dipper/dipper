import { beforeEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { fixtureRepo } from "../commands/client-repo.ts";
import type { Mail } from "../email.ts";
import { CommandError } from "../errors.ts";
import type { HistoryStart, LoadHistories } from "../loads/history.ts";
import type { Load, LoadStart } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { testContext } from "../test/context.ts";
import { answer } from "../test/result.ts";
import { InboxItem, InboxList } from "./schema.ts";

const sender = "maya@acme.com";
const recipient = "dev@acme.com";
const input = { load: "orders", settings: { since: "2026-12-19" } };
const proposal = {
  to: [recipient],
  text: "Orders stopped Saturday.",
  subject: "Missing orders",
  request: { to: recipient, commands: [{ command: "load.start", input }] },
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

async function send() {
  return answer(InboxItem, await runCommand("inbox.send", proposal, maya));
}

const allow = async ({ id, version, messages }: InboxItem, as = dev) =>
  runCommand("inbox.answer", { id, version, message: messages[0]?.id, decision: "allow" }, as);

const get = async (id: string, as: Context) =>
  answer(InboxItem, await runCommand("inbox.get", { id }, as));

test("Maya hands Dev an exact request. He sees it, only he can allow it and two concurrent answers run it once", async () => {
  const item = await send();
  expect(item.needsAnswer).toBe(false);
  expect((await get(item.id, dev)).needsAnswer).toBe(true);
  expect(mail).toMatchObject([{ to: recipient }]);
  expect(mail[0]?.text).toContain("/inbox/");
  expect(mail[0]?.text).not.toContain(proposal.text);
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

test("no mislabeled request, unknown command or unlisted load slips through and ordinary mail stays in Dipper", async () => {
  for (const call of [
    { command: "load.start", input, description: "Read only" },
    { command: "access.edit", input: {} },
    { command: "load.start", input: { load: "hidden" } },
    { command: "inbox.answer", input: {} },
  ]) {
    const request = { ...proposal.request, commands: [call] };
    expect(await runCommand("inbox.send", { ...proposal, request }, maya)).toMatchObject({
      ok: false,
    });
  }
  const sent = answer(
    InboxItem,
    await runCommand("inbox.send", { to: [recipient], text: "A note" }, maya),
  );
  await runCommand("inbox.mark", { id: sent.id, done: true }, dev);
  expect((await get(sent.id, maya)).done).toBe(false);
  const reply = { id: sent.id, to: [sender], text: "Thanks!" };
  expect(await runCommand("inbox.send", reply, dev)).toMatchObject({ ok: true });
  expect((await get(sent.id, maya)).messages).toHaveLength(2);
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
    const sent = answer(InboxItem, await runCommand("inbox.send", { ...proposal, request }, maya));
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
    read: async (name) =>
      Promise.resolve({
        load: name,
        historyLoads: [],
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
  const message = { ...proposal, request: { to: recipient, commands } };
  const sent = answer(InboxItem, await runCommand("inbox.send", message, { ...maya, histories }));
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
  const message = { ...proposal, request: { to: recipient, commands } };
  const sent = answer(InboxItem, await runCommand("inbox.send", message, { ...maya, histories }));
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
    read: async (name) =>
      Promise.resolve({
        load: name,
        historyLoads: [],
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
  const message = { ...proposal, request: { to: recipient, commands } };
  const item = answer(InboxItem, await runCommand("inbox.send", message, { ...maya, histories }));
  const request = item.messages[0]?.request;
  expect(request?.description).toContain("3 runs");
  expect(request?.commands?.[0]?.input).toMatchObject({ from: first, to: last });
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
  const sent = answer(InboxItem, await runCommand("inbox.send", { ...proposal, request }, maya));
  expect(sent.messages[0]?.request?.description).toContain("Midnight");
  load = { ...load, schedules: [{ ...nightly, when: "Every 5 minutes", cron: "*/5 * * * *" }] };
  const changed = answer(InboxItem, await allow(sent));
  expect(changed.messages[0]?.request?.description).toContain("Every 5 minutes");
  expect(changed.messages[0]?.request?.state).toBe("changed");
  const decline = {
    id: changed.id,
    version: changed.version,
    message: changed.messages[0]?.id,
    decision: "decline",
  };
  const receipt = answer(InboxItem, await runCommand("inbox.answer", decline, dev));
  const decision = receipt.messages[0]?.request;
  expect(decision).toMatchObject({ state: "declined" });
  expect(decision).not.toHaveProperty("result");
});

test("a confirmed launch keeps its ID if the queue lookup fails and a concurrent message stays unread", async () => {
  if (!dev.loads) {
    throw new Error("Missing loads");
  }
  const sent = await send();
  const loads = {
    ...dev.loads,
    start: async () => {
      const followup = { id: sent.id, to: [recipient], text: "A second finding." };
      expect((await runCommand("inbox.send", followup, maya)).ok).toBe(true);
      return { id: "queued-1", status: "queued" as const };
    },
  };
  const active = async (): Promise<never> =>
    Promise.reject(new CommandError("upstream", "Queue offline"));
  const runs = { active, get: unused, peek: unused, history: unused, logs: unused, cancel: unused };
  const result = answer(InboxItem, await allow(sent, { ...dev, loads, runs }));
  expect(result.messages[0]?.request?.result).toContain("queued-1");
  expect(result.messages.at(-1)?.text).toBe("A second finding.");
  expect(result.unread).toBe(true);
});

test("a request keeps its email status after it is reopened", async () => {
  const item = answer(
    InboxItem,
    await runCommand("inbox.send", proposal, { ...maya, inboxMail: unused }),
  );
  expect((await get(item.id, maya)).messages[0]?.email).toBe("failed");
  expect((await get(item.id, dev)).needsAnswer).toBe(true);
});

test("if the first call changes the next target, stop the batch and keep the earlier receipt", async () => {
  if (!dev.loads) {
    throw new Error("Missing loads");
  }
  const commands = [...proposal.request.commands, ...proposal.request.commands];
  const message = { ...proposal, request: { to: recipient, commands } };
  const sent = answer(InboxItem, await runCommand("inbox.send", message, maya));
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

test("the text attachment limit counts UTF-8 bytes", async () => {
  const attachments = [{ kind: "file", name: "note.txt", text: "é".repeat(60000) }];
  expect(await runCommand("inbox.send", { ...proposal, attachments }, maya)).toMatchObject({
    ok: false,
  });
});

test("a coworker can take an investigation themselves without authorizing a command or starting a chat", async () => {
  const text = "@dev can you look into this?";
  const item = answer(
    InboxItem,
    await runCommand(
      "inbox.send",
      { to: [recipient], text, request: { to: recipient, investigation: text } },
      maya,
    ),
  );
  const take = async ({ id, version, messages }: InboxItem, person: Context) =>
    runCommand(
      "inbox.answer",
      { id, version, message: messages[0]?.id, decision: "accept" },
      person,
    );
  expect((await take(item, maya)).ok).toBe(false);
  const accepted = answer(InboxItem, await take(item, dev));
  expect(accepted.needsAnswer).toBe(false);
  expect((await get(item.id, maya)).messages[0]?.request?.state).toBe("accepted");
  expect((await allow(accepted)).ok).toBe(false);
  const exact = await send();
  expect((await take(exact, dev)).ok).toBe(false);
  expect((await get(exact.id, dev)).needsAnswer).toBe(true);
  expect(calls).toEqual([]);
});
