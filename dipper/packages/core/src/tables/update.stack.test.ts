// The numbered schema changes on this run's Postgres: a new database, one at an older version, and
// one made before the changes were numbered all end with the same tables, columns, and indexes.
import { expect, it, onTestFinished } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { InboxItem } from "../inbox/schema.ts";
import { runCommand } from "../registry.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { testContext } from "../test/context.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { answer } from "../test/result.ts";
import { aiKeysOf } from "../ai/keys.ts";
import { postgresStores, storeMigration } from "../stores.ts";
import { KEY, oldFile, SECRET } from "../test/old-ai-key.ts";
import { CHANGES } from "./changes.ts";
import { withAlertRuns } from "../alerts/history.ts";
import { sqlAlerts } from "../alerts/sql.ts";
import { withRuns } from "../routines/history.ts";
import { sqlRoutines } from "../routines/sql.ts";
import { sqlWork } from "../kernel/sql.ts";
import { applyChanges, checkSchema, updateSchema } from "./update.ts";

const STARTS = ["schema_empty", "schema_older", "schema_unnumbered"] as const;
const HISTORY = "schema_history";
const ALERTS = "schema_alerts";
const AI_KEYS = "schema_ai_keys";
const PROPOSALS = "schema_proposals";
const BRAND = "schema_brand";
const { connect, urlOf } = testDatabases(
  ...STARTS,
  HISTORY,
  ALERTS,
  AI_KEYS,
  PROPOSALS,
  BRAND,
  "schema_inbox",
);

/**
 * The database's shape: each column with its type, nullability, and default, and each index and
 * constraint. Columns go by name, since a column a change added comes last in its table.
 */
async function shapeOf(database: string) {
  const sql = connect(database);
  const columns = await sql.query(
    `SELECT table_name, column_name, data_type, is_nullable, column_default, is_identity
     FROM information_schema.columns WHERE table_schema = 'public'
     ORDER BY table_name, column_name`,
  );
  const indexes = await sql.query(
    `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
     ORDER BY tablename, indexname`,
  );
  const constraints = await sql.query(
    `SELECT conrelid::regclass::text AS on_table, conname, pg_get_constraintdef(oid) AS definition
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace
     ORDER BY on_table, conname`,
  );
  const { rows: version } = await sql.query("SELECT version FROM schema_version");
  return { columns: columns.rows, indexes: indexes.rows, constraints: constraints.rows, version };
}

it("brings a new, an older, and an unnumbered database to the same shape", async () => {
  const [empty, older, unnumbered] = STARTS;
  expect(await updateSchema(connect(empty))).toEqual({ from: 0, to: CHANGES.length });
  // An older database: one a server updated when change 1 was the last.
  await updateSchema(connect(older), CHANGES.slice(0, 1));
  expect((await rejectionOf(checkSchema(connect(older)))).message).toMatch(
    new RegExp(`version 1 .* needs version ${String(CHANGES.length)}`),
  );
  expect(await updateSchema(connect(older))).toEqual({ from: 1, to: CHANGES.length });
  // A database made before changes were numbered: every table as it was, with no version.
  const before = connect(unnumbered);
  await before.transaction(async (tx) => applyChanges(tx, CHANGES));
  await updateSchema(before);

  const shape = await shapeOf(empty);
  expect(shape.version).toEqual([{ version: CHANGES.length }]);
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "alert_run", column_name: "as_of" }),
  );
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "routine", column_name: "skill_inputs" }),
  );
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "routine_run", column_name: "cost_usd" }),
  );
  expect(await shapeOf(older)).toEqual(shape);
  expect(await shapeOf(unnumbered)).toEqual(shape);
  const completion: Promise<unknown> = checkSchema(connect(empty));
  expect(await completion).toBeUndefined();
});

it("lets two servers start at once, one after the other", async () => {
  const [empty] = STARTS;
  await connect(empty).query("DROP TABLE schema_version");
  await Promise.all([updateSchema(connect(empty)), updateSchema(connect(empty))]);
  const { rows } = await connect(empty).query("SELECT version FROM schema_version");
  expect(rows).toEqual([{ version: CHANGES.length }]);
});

it("keeps what an alert's owner was told when the kernel takes over its runs", async () => {
  const sql = connect(ALERTS);
  const copies = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("FROM alert_run")),
  );
  await updateSchema(sql, CHANGES.slice(0, copies));
  await sql.query(`INSERT INTO alert (id, owner, name, query, check_sql, schedule, channel, options,
      state, created_at, updated_at)
    VALUES ('a', 'sam@acme.com', 'Low', '{"measures":["orders.count"]}', 'SELECT 1', '0 9 * * *',
      'email', '{}', 'active', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`);
  await sql.query(`INSERT INTO alert_run (alert, at, outcome, check_row, error, sent, as_of)
    VALUES ('a', '2026-11-02T14:00:00Z', 'true', '{"value":3,"triggered":true}', NULL, true, '2026-11-02'),
      ('a', '2026-11-03T14:00:00.250Z', 'failed', NULL, 'Cube failed', false, NULL)`);
  await updateSchema(sql);
  const alerts = withAlertRuns(sqlAlerts(sql), sqlWork(sql));
  expect(await alerts.runs("a", 10)).toEqual([
    {
      ...{ at: "2026-11-03T14:00:00.250Z", outcome: "failed", error: "Cube failed" },
      ...{ row: null, asOf: null, sent: false },
    },
    {
      ...{ at: "2026-11-02T14:00:00.000Z", outcome: "true", error: null },
      ...{ row: { value: 3, triggered: true }, asOf: "2026-11-02", sent: true },
    },
  ]);
  expect((await alerts.list()).map(({ lastRun }) => lastRun)).toEqual([
    { at: "2026-11-03T14:00:00.250Z", outcome: "failed" },
  ]);
  expect(await alerts.forgetCopied("2026-11-03T00:00:00Z")).toBe(1);
  expect(await alerts.runs("a", 10)).toHaveLength(2);
});

it("keeps routines' history when the kernel takes over their runs, and lets one that waits go on", async () => {
  const sql = connect(HISTORY);
  await updateSchema(sql, CHANGES.slice(0, 14));
  await sql.query(`INSERT INTO routine (id, owner, name, kind, schedule, prompt, delivery,
      conversation, state, created_at, updated_at)
    VALUES ('r', 'sam@acme.com', 'Orders', 'recurring', '0 9 * * *', 'Orders?', 'always',
      '7', 'active', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`);
  await sql.query(`INSERT INTO routine_run (routine, at, outcome, summary, error, conversation,
      cost_usd, request_id, continuation)
    VALUES ('r', '2026-11-02T14:00:00Z', 'ran', 'Six orders', NULL, '7', 0.25, NULL, NULL),
      ('r', '2026-11-03T14:00:00Z', 'skipped', NULL, 'Busy', '7', NULL, 'routine:r:3', NULL),
      ('r', '2026-11-04T14:00:00Z', 'waiting', NULL, NULL, '7', 0.5, 'routine:r:4',
        '{"questionId":"q","beforeCost":1,"timezone":"UTC","delivery":"always","updatedAt":"2026-11-01T00:00:00.000Z"}')`);
  await updateSchema(sql);
  const work = sqlWork(sql);
  const routines = withRuns(sqlRoutines(sql), work);
  const run = { summary: null, error: null, conversation: "7", costUsd: null };
  expect(await routines.runs("r", { limit: 10 })).toEqual([
    { ...run, at: "2026-11-04T14:00:00.000Z", outcome: "waiting", costUsd: 0.5 },
    { ...run, at: "2026-11-03T14:00:00.000Z", outcome: "skipped", error: "Busy" },
    {
      ...run,
      at: "2026-11-02T14:00:00.000Z",
      outcome: "ran",
      summary: "Six orders",
      costUsd: 0.25,
    },
  ]);
  expect(await routines.get("r")).toMatchObject({
    lastRun: { at: "2026-11-04T14:00:00.000Z", outcome: "waiting" },
    spendUsd: 0.75,
  });
  // Its request keeps its name, so the turn that already started isn't started again.
  expect(await routines.waiting("7")).toBe(true);
  expect(await work.read("r_routine:r:4")).toMatchObject({
    state: "waiting",
    person: "sam@acme.com",
  });
  expect(await routines.forgetCopied("2026-11-03T00:00:00Z")).toBe(1);
});

it("protects unfinished work and retires only messaging during the Inbox upgrade", async () => {
  const sql = connect("schema_inbox");
  await updateSchema(sql, CHANGES.slice(0, 15));
  await sql.query(`INSERT INTO routine (id,owner,name,kind,prompt,delivery,state,created_at,updated_at,senders)
 VALUES ('old','a','Triage','recurring','Check','always','active',now(),now(),'["b"]')`);
  await sql.query(
    `INSERT INTO inbox_thread VALUES ('a',1,'{"source":"alert","participants":["a"]}'),('b',1,'{"source":"message"}')`,
  );
  await sql.query(`INSERT INTO run (id,task,input,person,asked_by,via,origin,state,change,passed,began,stuck,poked,tries,created)
 VALUES ('r_old','command:in_order','{}','a','b','person','inbox:b','waiting',false,false,false,false,false,0,now())`);
  expect((await rejectionOf(updateSchema(sql))).message).toContain("Finish, settle");
  await sql.query("UPDATE run SET state='stopped' WHERE id='r_old'");
  await updateSchema(sql);
  expect((await sql.query("SELECT body FROM inbox_thread")).rows).toEqual([
    { body: { source: "alert" } },
  ]);
  expect(await sqlRoutines(sql).get("old")).toMatchObject({ state: "paused", schedule: null });
});

it("turns a skill proposal that waits into a request its approver can allow", async () => {
  const sql = connect(PROPOSALS);
  const requests = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("skill-proposal:")),
  );
  await updateSchema(sql, CHANGES.slice(0, requests));
  const [sam, maya] = ["sam@acme.com", "maya@acme.com"];
  const id = "skill-proposal:1";
  const text = "---\nname: tidy\ndescription: Tidy cards.\n---\n\nKeep cards “compact”.\n";
  const skill = { skill: "tidy", text };
  const payload = { ...skill, priorHash: "0", digest: "1", proposer: sam };
  const at = "2026-12-27T00:00:00.000Z";
  const header = { id, source: "approval", subject: "Skill proposal: tidy", starter: sam };
  const thread = {
    ...{ ...header, updatedAt: at, version: 1 },
    messages: [
      {
        ...{ id: "m", at, author: sam, text: "Proposed skill tidy (1)", question: true },
        request: {
          ...{ to: maya, commands: [], description: "Publish skill tidy", target: "tidy" },
          ...{ details: JSON.stringify(payload), state: "pending" },
        },
      },
    ],
  };
  await sql.query("INSERT INTO inbox_thread (id, version, body) VALUES ($1, 1, $2::jsonb)", [
    id,
    JSON.stringify(thread),
  ]);
  for (const person of [sam, maya]) {
    await sql.query(
      `INSERT INTO inbox_member (thread, person, version, updated_at, summary, unread, done, needs_answer)
      VALUES ($1, $2, 1, $3, '{}', true, false, true)`,
      [id, person, at],
    );
  }
  await updateSchema(sql);
  const stores = await postgresStores(urlOf(PROPOSALS), fail);
  onTestFinished(stores.close);
  expect((await stores.inbox.get(sam, id))?.needsAnswer).toBe(false);
  expect(await stores.inbox.get(maya, id)).toMatchObject({
    needsAnswer: true,
    messages: [
      { id, author: "Dipper", request: { commands: [{ command: "skill.publish", input: skill }] } },
    ],
  });
  const repoDir = await fixtureRepo();
  const person = findPerson(await readAccessFile(repoDir), maya);
  const cube = { apiUrl: "", secret: "test" };
  const context = testContext({ ...stores, repoDir, person, cube });
  const allow = async (version: number) =>
    answer(
      InboxItem,
      await runCommand("inbox.answer", { id, version, decision: "allow" }, context),
    );
  // It was never checked the way a request is, so the first yes shows what it would do now.
  const shown = await allow(1);
  expect(shown.messages[0]?.request).toMatchObject({
    state: "changed",
    description: "Publish a skill · tidy · new",
  });
  expect((await allow(shown.version)).messages[0]?.request?.state).toBe("succeeded");
  expect(await readFile(join(repoDir, "skills/tidy/SKILL.md"), "utf8")).toBe(text);
});

it("copies the AI keys an earlier Dipper kept in files, once", async () => {
  const openai = "https://api.openai.com/v1";
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-ai-keys-"));
  await mkdir(join(dataDir, "ai-keys"));
  await writeFile(join(dataDir, "ai-keys", "openai.json"), await oldFile("openai", openai));
  const copies = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("aiKeys")),
  );
  await updateSchema(connect(AI_KEYS), CHANGES.slice(0, copies));
  const auth = { secret: SECRET, databaseUrl: urlOf(AI_KEYS) };
  const migrate = storeMigration({ auth, dataDir }, fail);
  await migrate?.();
  const stores = await postgresStores(auth.databaseUrl, fail);
  try {
    const keys = aiKeysOf({ auth }, { keychain: stores.keychain });
    expect(await keys.open("openai", openai)).toBe(KEY);
    // Removed while its file is still there, it stays removed.
    await keys.remove("openai");
    await migrate?.();
    expect(await keys.status("openai", openai)).toEqual({ source: "none" });
  } finally {
    await stores.close();
  }
});

it("copies the brand context an older Dipper kept in a file, once", async () => {
  const repoDir = await fixtureRepo();
  const file = join(repoDir, "context.md");
  await writeFile(file, "From the file.\n");
  const before = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("TABLE IF NOT EXISTS brand_context")),
  );
  const copied = async () => {
    const auth = { secret: SECRET, databaseUrl: urlOf(BRAND) };
    await storeMigration({ auth, repoDir }, fail)?.();
    const stores = await postgresStores(auth.databaseUrl, fail);
    onTestFinished(async () => stores.close());
    return stores.brandContext;
  };
  await updateSchema(connect(BRAND), CHANGES.slice(0, before));
  const store = await copied();
  expect(await store.latest()).toMatchObject({ version: 1, text: "From the file.\n", by: null });
  const mine = { text: "Mine.", by: "maya@acme.com", replaces: 1 };
  expect(await Promise.all([store.publish(mine), store.publish(mine)])).toContain(false);
  expect(await (await copied()).history(5)).toMatchObject([
    { version: 2, text: "Mine.", by: "maya@acme.com" },
    { version: 1 },
  ]);
});
