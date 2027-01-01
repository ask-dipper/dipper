// The action log on this run's Postgres, beside usage that forgets (concept/measurement.md).
import { expect, it, onTestFinished } from "bun:test";
import { randomUUID } from "node:crypto";
import { postgresStores } from "../stores.ts";
import { updateSchema } from "../tables/update.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { sqlAudit } from "./audit-sql.ts";
import type { AuditMetadata, AuditStore } from "./audit.ts";

const db = "usage_audit";
const decisions = "usage_decisions";
const databases = testDatabases(db, decisions);
const at = "2026-11-18T12:00:00.000Z";
const person = "sam@acme.com";

it("still shows the decisions people made about work before jobs, without their words", async () => {
  const stores = await postgresStores(databases.urlOf(decisions), fail, { makeTables: true });
  onTestFinished(stores.close);
  await databases.connect(decisions).query(
    `INSERT INTO action_log (run, task, person, at, what, by, via, shown, because, outcome)
     VALUES ('r_1', 'command:send', $1, $2, 'declined', $1, 'person', 'private', 'private', NULL),
       ('r_2', 'command:send', $1, $2, 'settled', $1, 'person', 'private', 'private', 'It happened.')`,
    [person, at],
  );
  const actions = await stores.audit?.list({});
  expect(new Set(actions?.map(({ command }) => command))).toEqual(
    new Set(["run.answer", "run.settle"]),
  );
  expect(JSON.stringify(actions)).not.toContain("private");
});

it("authorizes an action once, and keeps its record once usage is forgotten", async () => {
  const sql = databases.connect(db);
  await updateSchema(sql);
  const stores = await postgresStores(databases.urlOf(db), fail);
  onTestFinished(stores.close);
  const audit = sqlAudit(sql);
  const operation = randomUUID();
  const action: Parameters<AuditStore["authorize"]>[0] = {
    operation,
    person,
    at,
    command: "export.dataset",
    surface: "web",
  };
  const claims = await Promise.all([
    audit.authorize(action),
    sqlAudit(databases.connect(db)).authorize(action),
  ]);
  expect(claims.filter((claim) => claim)).toHaveLength(1);
  expect(await audit.list({})).toEqual([{ ...action, finished: null, outcome: null }]);
  await audit.finish(operation, "done", at);
  const call = { at, command: "query.run", surface: "chat", ms: 4, app: null, ok: true } as const;
  stores.usage.record({ ...call, person });
  await stores.settled();
  await stores.usage.retirePerson(person, "sam (former)");
  const people = async () => (await sql.query("SELECT person FROM usage_event")).rows;
  expect(await people()).toEqual([{ person: "sam (former)" }]);
  await stores.rollUp("2027-02-17");
  expect(await people()).toEqual([]);
  expect(await stores.usage.totals("2026-11-18", "2026-11-19")).toMatchObject([
    { command: "query.run", calls: 1, people: 1 },
  ]);
  expect(await audit.list({})).toEqual([{ ...action, outcome: "done", finished: at }]);
  expect(await audit.authorize(action)).toBe(false);
});

it("replaces reserved details with the outcome's, and reads a JSON string as damage", async () => {
  const sql = databases.connect(db);
  const audit = sqlAudit(sql);
  const base = {
    person: "grants@acme.com",
    surface: "web",
    at: "2026-11-18T14:00:00.000Z",
  } as const;
  const reserved = { grant: "token", scopes: ["read"] } satisfies AuditMetadata;
  const learned = { ...reserved, id: "abc" };
  const [replaced, kept, damaged] = [randomUUID(), randomUUID(), randomUUID()];
  for (const operation of [replaced, kept, damaged]) {
    await audit.authorize({ ...base, operation, command: "token.create", metadata: reserved });
  }
  await audit.finish(replaced, "done", base.at, learned);
  await audit.finish(kept, "done", base.at);
  await sql.query(
    `INSERT INTO action_log (run, task, person, by, via, at, what, details)
     SELECT run, task, person, by, via, at, 'done', to_jsonb($1::text) FROM action_log WHERE run=$2`,
    [JSON.stringify(reserved), damaged],
  );
  const rows = new Map((await audit.list({})).map((row) => [row.operation, row.metadata]));
  expect(rows.get(replaced)).toEqual(learned);
  expect(rows.get(kept)).toEqual(reserved);
  expect(rows.get(damaged)).toBe("unreadable");
});
