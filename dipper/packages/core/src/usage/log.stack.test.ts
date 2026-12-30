// The one log on Postgres (concept/measurement.md#the-action-log): old records move into it whole or not at
// all, it is never rewritten, and nothing that needs it goes ahead without it.
import { expect, it, onTestFinished } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { RoutineView } from "../routines/schema.ts";
import { postgresStores } from "../stores.ts";
import { CHANGES } from "../tables/changes.ts";
import { updateSchema } from "../tables/update.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { memoryStore } from "../test/tokens.ts";
import { sqlAudit } from "./audit-sql.ts";

const databases = testDatabases("log_moved", "log_broken", "log_blocked");
const ONE_LOG = CHANGES.findIndex((steps) =>
  steps.some((step) => typeof step === "string" && step.includes("RENAME TO action_log")),
);
const at = "2026-11-18T12:00:00.000Z";
const later = "2026-11-18T12:00:01.250Z";
const SAM = "sam@acme.com";
const cube = salesCube();

/** A database as it was before the one log, holding one of everything it kept. */
async function older(name: string) {
  const sql = databases.connect(name);
  expect(ONE_LOG).toBeGreaterThan(0);
  await updateSchema(sql, CHANGES.slice(0, ONE_LOG));
  const token = { grant: "token", scopes: ["read"] };
  for (const [operation, outcome, finished, metadata] of [
    ["a", "authorized", null, null],
    ["b", "succeeded", later, token],
    ["c", "failed", later, null],
    ["d", "aborted", later, null],
    ["e", "unknown", later, { from: "a later version" }],
  ]) {
    await sql.query(
      `INSERT INTO audit_action (operation, command, person, surface, at, outcome, finished, metadata)
       VALUES ($1, 'token.create', $2, 'web', $3, $4, $5, $6)`,
      [operation, SAM, at, outcome, finished, metadata],
    );
  }
  for (const [id, state, status, said] of [
    ["f", "made", 200, "ok"],
    ["g", "refused", 404, "no such ad"],
    ["h", "unsure", null, null],
  ]) {
    await sql.query(
      `INSERT INTO outside_change (id, at, person, function, connection, request, state, status, answer)
       VALUES ($1, $2, $3, 'workspace.pause', 'ads', 'ads PATCH /ads/1', $4, $5, $6)`,
      [id, at, SAM, state, status, said],
    );
  }
  await sql.query(
    `INSERT INTO run_log (run, task, person, at, what, by, via, shown)
     VALUES ('r_one', 'command:send', $1, $2, 'agreed', $1, 'person', 'Send it?')`,
    [SAM, at],
  );
  return sql;
}

it("takes in every old action and outside change, with its times, details and outcome", async () => {
  const sql = await older("log_moved");
  await updateSchema(sql);
  const log = sqlAudit(sql);
  const base = { command: "token.create", person: SAM, surface: "web", at } as const;
  expect(await log.list({})).toEqual([
    {
      ...base,
      operation: "work:1",
      command: "run.answer",
      surface: "work",
      outcome: "done",
      finished: at,
      run: "r_one",
    },
    { ...base, operation: "e", outcome: "unknown", finished: later, metadata: "unreadable" },
    { ...base, operation: "d", outcome: "stopped", finished: later },
    { ...base, operation: "c", outcome: "failed", finished: later },
    {
      ...{ ...base, operation: "b", outcome: "done", finished: later },
      metadata: { grant: "token", scopes: ["read"] },
    },
    { ...base, operation: "a", outcome: null, finished: null },
  ]);
  const about = { function: "workspace.pause", connection: "ads", service: "connection" } as const;
  const change = { at, person: SAM, ...about };
  const request = "ads PATCH /ads/1";
  expect(await log.changes({ limit: 10 })).toEqual([
    { ...change, id: "h", request, state: "unknown", status: null, answer: null },
    { ...change, id: "g", request, state: "failed", status: 404, answer: "no such ad" },
    { ...change, id: "f", request, state: "done", status: 200, answer: "ok" },
  ]);
  const gone =
    "SELECT to_regclass('audit_action') AS audit, to_regclass('outside_change') AS changes";
  expect((await sql.query(gone)).rows).toEqual([{ audit: null, changes: null }]);
  // An operation from before the move can't start again, and an unfinished one can still end.
  expect(await log.authorize({ ...base, operation: "b" })).toBe(false);
  await log.finish("a", "done", later);
  await log.finish("a", "failed", later);
  expect((await log.list({})).at(-1)).toMatchObject({ operation: "a", outcome: "done" });
});

it("undoes the whole move when one record can't come along", async () => {
  const sql = await older("log_broken");
  await sql.query("UPDATE outside_change SET id = 'a' WHERE id = 'f'");
  await rejectionOf(updateSchema(sql));
  const kept = await sql.query(
    `SELECT (SELECT count(*)::int FROM audit_action) AS audit,
       (SELECT count(*)::int FROM outside_change) AS changes, (SELECT count(*)::int FROM run_log) AS work`,
  );
  expect(kept.rows).toEqual([{ audit: 5, changes: 3, work: 1 }]);
});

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
  const asked = await run(
    "inbox.request",
    { to: SAM, commands: [{ command: "pin.add", input: { app: "sales" } }] },
    "maya@acme.com",
  );
  expect(asked).toMatchObject({ ok: true });
  const before = await pins();
  const [request] = (await stores.inbox.list(SAM)).filter(({ needsAnswer }) => needsAnswer);
  const allow = async () =>
    run("inbox.answer", { id: request?.id, version: request?.version, decision: "allow" });

  await sql.query("ALTER TABLE action_log ADD CONSTRAINT blocked CHECK (false) NOT VALID");
  now = new Date("2026-11-18T14:05:00.000Z");
  const refused = { ok: false, error: { code: "upstream" } };
  expect(await run("token.create", { name: "New", days: 7 })).toMatchObject(refused);
  expect(await run("token.revoke", { id: "gone" })).toMatchObject({ error: { code: "not_found" } });
  expect(losses).toMatchObject([{ command: "token.revoke", stage: "start" }]);
  await pass().catch(() => undefined);
  await allow().catch(() => undefined);
  expect(await run("whoami", {})).toMatchObject({ ok: true });
  expect([tokens.days, await pins()]).toEqual([[], before]);

  await sql.query("ALTER TABLE action_log DROP CONSTRAINT blocked");
  expect(await run("token.create", { name: "New", days: 7 })).toMatchObject({ ok: true });
  expect(await allow()).toMatchObject({ ok: true });
  expect(await pins()).toBe(before + 1);
  now = new Date("2026-11-19T14:05:00.000Z");
  expect(await pass()).toBe(1);
  expect((await stores.routines.runs(id, { limit: 5 })).at(0)).toMatchObject({ outcome: "ran" });
});
