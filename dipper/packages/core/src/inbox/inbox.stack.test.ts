// Exercise actual transaction boundaries across separately opened servers. Only Dagster
// and the model are doubles. Access, Postgres, Cube and the commands are Acme's.
import { expect, it, onTestFinished } from "bun:test";
import type { Context } from "../command.ts";
import { contextFor } from "../context.ts";
import { RoutineView, type RoutineRun } from "../routines/schema.ts";
import { routineNotice } from "../routines/notice.ts";
import { runCommand } from "../registry.ts";
import { postgresStores } from "../stores.ts";
import { answer } from "../test/result.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import { stackConfig } from "../test/stack.ts";

const name = "dipper_inbox_test";
const databases = testDatabases(name);
const url = databases.urlOf(name);
const recipient = "dev@acme.com";

const REPORTED: Omit<RoutineRun, "at"> = {
  ...{ outcome: "ran", summary: "Late", error: null },
  ...{ conversation: "chat", costUsd: 0 },
};

async function open(email: string) {
  const stores = await postgresStores(url, fail, { makeTables: true });
  onTestFinished(stores.close);
  const ctx = await contextFor(stackConfig, email, { name: "cli", via: "process", scope: "write" });
  return { ...ctx, ...stores };
}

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
