import { beforeEach, describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { addressed } from "../inbox/access.ts";
import { InboxItem, InboxList } from "../inbox/schema.ts";
import { RoutineView } from "../routines/schema.ts";
import type { RoutineTurnResult } from "../routines/runner.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { clientRepo } from "../test/client-repo.ts";

const fake = salesCube();
let sam: Context;
let maya: Context;

beforeEach(async () => {
  const db = memoryStores((error) => {
    throw error;
  });
  const repo = await clientRepo(false);
  sam = { ...fake.as("sam@acme.com", repo), ...db };
  maya = { ...fake.as("maya@acme.com", repo), ...db };
});

test("a note is unread, visible only to its owner and their chat, and Done can be undone", async () => {
  const item = answer(
    InboxItem,
    await runCommand("inbox.send", { text: "Compare sales by week" }, sam),
  );
  const { id, version } = item;
  expect(item).toMatchObject({
    unread: true,
    done: false,
    messages: [{ text: "Compare sales by week" }],
  });
  expect(answer(InboxList, await runCommand("inbox.list", {}, maya))).toEqual({
    items: [],
    unread: 0,
  });
  for (const name of ["inbox.mark", "inbox.get"]) {
    const input = name === "inbox.mark" ? { id, done: true } : { id };
    expect(await runCommand(name, input, maya)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  }
  const chat: Context = { ...sam, surface: { name: "chat" } };
  expect(answer(InboxList, await runCommand("inbox.list", {}, chat)).unread).toBe(1);
  expect(answer(InboxItem, await runCommand("inbox.get", { id }, chat)).messages[0]?.text).toBe(
    "Compare sales by week",
  );
  expect(await runCommand("inbox.mark", { id, version, done: true }, sam)).toMatchObject({
    result: { done: true, unread: false },
  });
  expect(answer(InboxList, await runCommand("inbox.list", {}, sam))).toEqual({
    items: [],
    unread: 0,
  });
  expect(
    answer(InboxList, await runCommand("inbox.list", { view: "done" }, sam)).items[0]?.id,
  ).toBe(id);
  expect(await runCommand("inbox.mark", { id, done: false, unread: true }, sam)).toMatchObject({
    result: { done: false, unread: true },
  });
});

test("an API token, MCP and a render token cannot read a private inbox", async () => {
  for (const surface of [
    { name: "web", via: "token" },
    { name: "web", via: "render" },
    { name: "mcp", profile: "developer", scope: "write" },
  ] as const) {
    expect(await runCommand("inbox.list", {}, { ...sam, surface })).toMatchObject({ ok: false });
  }
});

const REPORT = {
  ...{ outcome: "ran", summary: "Six orders", error: null },
  ...{ conversation: "own", costUsd: 0 },
} as const;

test("routine questions, news and failures share the run's conversation, while a quiet run leaves Done alone", async () => {
  const { id } = answer(
    RoutineView,
    await runCommand(
      "routine.create",
      { name: "Orders", schedule: "0 9 * * *", prompt: "Orders?" },
      sam,
    ),
  );
  // Each run's looks at its turn, in order.
  const looks: Partial<RoutineTurnResult>[] = [];
  const runner = fakeRunner({
    start: async ({ delivery, updatedAt }) =>
      Promise.resolve({
        conversation: "own",
        turn: { beforeCost: 0, timezone: sam.timezone, delivery, updatedAt },
      }),
    look: async () => {
      const next = looks.shift();
      return Promise.resolve(next && Object.assign({ ...REPORT }, next));
    },
  });
  let minutes = 0;
  const clock = (): Context => ({
    ...sam,
    now: () => new Date(sam.now().getTime() + minutes * 60_000),
    routineRunner: runner,
  });
  const next = async (look: Partial<RoutineTurnResult>) => {
    looks.push(look);
    minutes += 2;
    await dueRoutines(clock(), runner);
  };
  const run = async (look: Partial<RoutineTurnResult>) => {
    await runCommand("routine.run", { id }, clock());
    await next(look);
  };
  const list = async () => answer(InboxList, await runCommand("inbox.list", {}, sam));
  const waits = { outcome: "waiting", summary: null } as const;
  await run({ outcome: "quiet" });
  expect((await list()).unread).toBe(0);
  await run(waits);
  expect((await list()).items).toEqual([]);
  await next({ ...waits, questionId: "approval" });
  const [question] = (await list()).items;
  expect(question).toMatchObject({ source: "routine", needsAnswer: true, conversation: "own" });
  // The same question again is no news.
  await runCommand("inbox.mark", { id: question?.id, unread: false }, sam);
  await next({ ...waits, questionId: "approval" });
  expect((await list()).unread).toBe(0);
  await next(waits);
  expect((await list()).items).toEqual([]);
  expect((await sam.routines?.get(id))?.lastRun).toMatchObject({ outcome: "waiting" });
  await next({});
  const { items } = await list();
  expect(items).toMatchObject([{ needsAnswer: false, preview: "Six orders" }]);
  expect(await sam.routines?.runs(id, { limit: 10 })).toHaveLength(2);
  expect(
    await runCommand(
      "inbox.mark",
      { id: question?.id, version: question?.version, done: true },
      sam,
    ),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
  await runCommand("inbox.mark", { id: question?.id, done: true }, sam);
  await run({ outcome: "quiet" });
  expect((await list()).items).toEqual([]);
  await run({ ...waits, questionId: "later" });
  expect((await list()).items[0]?.needsAnswer).toBe(true);
  await next({ outcome: "quiet" });
  expect((await list()).items).toEqual([]);
  const answered = await sam.inbox?.get("sam@acme.com", `routine-${id}`);
  expect(answered).toMatchObject({ needsAnswer: false, done: true, unread: false });
  await run({ outcome: "failed", summary: null, error: "Load failed" });
  expect((await list()).items).toMatchObject([{ unread: true, preview: "Load failed" }]);
});

test("a chat without contact access can address replies by handle without seeing email addresses", async () => {
  const item = answer(
    InboxItem,
    await runCommand(
      "inbox.send",
      { to: ["@sam"], text: "Check orders. Contact test@customer.example." },
      maya,
    ),
  );
  const chat: Context = { ...sam, surface: { name: "chat" } };
  const list = answer(InboxList, await runCommand("inbox.list", {}, chat));
  const read = answer(InboxItem, await runCommand("inbox.get", { id: item.id }, chat));
  expect(list.items[0]?.participants).toEqual(["@maya", "@sam"]);
  expect(read.messages[0]?.author).toBe("@maya");
  expect(JSON.stringify([list, read])).not.toContain("customer.example");
  expect(JSON.stringify([list, read])).not.toContain("acme.com");
  expect(
    (
      await runCommand(
        "inbox.send",
        { id: item.id, to: [read.starter], text: "I checked." },
        { ...chat, inboxApproved: true },
      )
    ).ok,
  ).toBe(true);
});

test("a routine whose record disappeared never falls back to an ordinary chat grant", async () => {
  const chat: Context = {
    ...maya,
    surface: { name: "chat" },
    origin: { conversation: "test-chat" },
  };
  const input = { to: ["@sam"], text: "Ready" };
  expect((await runCommand("inbox.grant", { people: input.to }, maya)).ok).toBe(true);
  expect(await runCommand("inbox.check", input, chat)).toMatchObject({ ok: true, result: true });
  const removed = { ...chat, origin: { conversation: "test-chat", routine: "old-routine" } };
  expect(await runCommand("inbox.check", input, removed)).toMatchObject({
    ok: true,
    result: false,
  });
  expect((await runCommand("inbox.send", input, removed)).ok).toBe(false);
});

describe("a support account", () => {
  let support: Context;

  beforeEach(async () => {
    const file = join(sam.repoDir, "access.yaml");
    const access = await readFile(file, "utf8");
    const row = "  - { email: help@dipper.dev, role: developer, support: true }\n";
    await writeFile(file, access.replace("groups: {", `${row}groups: {`));
    const person = { email: "help@dipper.dev", groups: [], admin: false, support: true } as const;
    support = { ...sam, person: { ...person, role: "developer" } };
  });

  test.each([
    { text: "Orders look low" },
    { text: "Can you check?", request: { to: "@sam", investigation: "Orders?" } },
    { text: "@dipper what sold?" },
  ])("can't write to a coworker, who couldn't reply: $text", async (message) => {
    const input = { ...message, to: ["@sam"] };
    const refused = { ok: false, error: { code: "forbidden" } };
    expect(await runCommand("inbox.send", input, support)).toMatchObject(refused);
    const asked = await addressed(support, input).catch((error: unknown) => error);
    expect(asked).toMatchObject({ code: "forbidden" });
    for (const reader of [sam, support]) {
      const inbox = await runCommand("inbox.list", {}, reader);
      expect(answer(InboxList, inbox).items).toEqual([]);
    }
  });

  test("keeps notes to itself, and @dipper answers them", async () => {
    const note = await runCommand("inbox.send", { text: "@dipper what sold?" }, support);
    const { id, messages } = answer(InboxItem, note);
    expect(messages.map(({ author }) => author)).toEqual(["help@dipper.dev", "Dipper"]);
    expect(await runCommand("inbox.get", { id }, support)).toMatchObject({ ok: true });
  });
});
