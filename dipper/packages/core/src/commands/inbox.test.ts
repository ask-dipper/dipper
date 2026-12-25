import { beforeEach, expect, test } from "bun:test";
import type { Context } from "../command.ts";
import { InboxList } from "../inbox/schema.ts";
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

beforeEach(async () => {
  const db = memoryStores((error) => {
    throw error;
  });
  const repo = await clientRepo(false);
  sam = { ...fake.as("sam@acme.com", repo), ...db };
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
