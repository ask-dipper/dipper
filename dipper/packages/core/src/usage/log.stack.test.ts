// The one log on Postgres (concept/measurement.md#the-action-log): it is never
// rewritten, and nothing that needs it goes ahead without it.
import { expect, it, onTestFinished } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { RoutineView } from "../routines/schema.ts";
import { postgresStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { memoryStore } from "../test/tokens.ts";

const databases = testDatabases("log_blocked");
const SAM = "sam@acme.com";
const cube = salesCube();

it("starts no change while the log is blocked, takes access away all the same, and goes on after", async () => {
  const name = "log_blocked";
  const stores = await postgresStores(databases.urlOf(name), fail, { makeTables: true });
  onTestFinished(stores.close);
  const sql = databases.connect(name);
  const repo = await clientRepo(false);
  const tokens = memoryStore();
  const losses: unknown[] = [];
  let now = new Date("2026-11-18T13:30:00.000Z"); // 8:30 in New York.
  const as = (email: string, more: Partial<Context> = {}): Context => ({
    ...{ ...cube.as(email, repo), ...stores, tokens },
    ...{ now: () => now, timezone: "America/New_York" },
    reportAuditLoss: (loss) => losses.push(loss),
    ...more,
  });
  const run = async (command: string, input: object, email = SAM) =>
    runCommand(command, input, as(email));
  const pass = async () =>
    dueRoutines(as(SAM), undefined, async (who) =>
      Promise.resolve(as(who, { surface: { name: "schedule" } })),
    );
  const pins = async () => (await stores.homeDesks.pins.list(SAM)).length;
  const task = { name: "command:pin.add", input: { app: "sales" } };
  const { id } = answer(
    RoutineView,
    await run("routine.create", { name: "Pin", schedule: "0 9 * * *", task }),
  );
  const before = await pins();

  await sql.query("ALTER TABLE action_log ADD CONSTRAINT blocked CHECK (false) NOT VALID");
  now = new Date("2026-11-18T14:05:00.000Z");
  const refused = { ok: false, error: { code: "upstream" } };
  expect(await run("token.create", { name: "New", days: 7 })).toMatchObject(refused);
  expect(await run("token.revoke", { id: "gone" })).toMatchObject({ error: { code: "not_found" } });
  expect(losses).toMatchObject([{ command: "token.revoke", stage: "start" }]);
  await pass().catch(() => undefined);
  expect(await run("whoami", {})).toMatchObject({ ok: true });
  expect([tokens.days, await pins()]).toEqual([[], before]);

  await sql.query("ALTER TABLE action_log DROP CONSTRAINT blocked");
  expect(await run("token.create", { name: "New", days: 7 })).toMatchObject({ ok: true });
  now = new Date("2026-11-19T14:05:00.000Z");
  expect(await pass()).toBe(1);
  expect(await pins()).toBe(before + 1);
  expect((await stores.routines.runs(id, { limit: 5 })).at(0)).toMatchObject({ outcome: "ran" });
});
