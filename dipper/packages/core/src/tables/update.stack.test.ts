// The numbered schema changes on this run's Postgres: a new database, one at an older version, and
// one made before the changes were numbered all end with the same tables, columns, and indexes.
import { describe, expect, it, onTestFinished } from "bun:test";
import { randomUUID } from "node:crypto";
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
import { goingChecks, turnedTrue, withRuns } from "../routines/history.ts";
import type { RoutineRun } from "../routines/schema.ts";
import { sqlRoutines } from "../routines/sql.ts";
import { sqlWork } from "../kernel/sql.ts";
import { applyChanges, checkSchema, updateSchema } from "./update.ts";

const STARTS = ["schema_empty", "schema_older", "schema_unnumbered"] as const;
const TWO_SERVERS = "schema_two_servers";
const HISTORY = "schema_history";
const ALERTS = "schema_alerts";
const STARTED = "schema_alert_started";
const GOING = "schema_alert_going";
const AI_KEYS = "schema_ai_keys";
const PROPOSALS = "schema_proposals";
const BRAND = "schema_brand";
const EVENTS = "schema_events";
const EXPORTED = "schema_events_exported";
const { connect, urlOf } = testDatabases(
  ...STARTS,
  TWO_SERVERS,
  HISTORY,
  ALERTS,
  STARTED,
  GOING,
  AI_KEYS,
  PROPOSALS,
  BRAND,
  EVENTS,
  EXPORTED,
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
  // A database made before changes were numbered: every table as change 1 has it, with no version.
  const before = connect(unnumbered);
  await before.transaction(async (tx) => applyChanges(tx, CHANGES.slice(0, 1)));
  await updateSchema(before);

  const shape = await shapeOf(empty);
  expect(shape.version).toEqual([{ version: CHANGES.length }]);
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "routine", column_name: "condition" }),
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
  const sql = connect(TWO_SERVERS);
  await Promise.all([updateSchema(sql), updateSchema(sql)]);
  const { rows } = await sql.query("SELECT version FROM schema_version");
  expect(rows).toEqual([{ version: CHANGES.length }]);
});

describe("an alert from before alerts were routines", () => {
  const at = "2026-11-01T00:00:00Z";
  const told: RoutineRun = {
    ...{ at: "2026-11-02T14:00:00.000Z", outcome: "ran", error: null, summary: null },
    ...{ conversation: null, costUsd: null },
    check: { triggered: true, row: { value: 3, triggered: true }, asOf: "2026-11-02", sent: true },
  };
  const failed: RoutineRun = {
    ...{ ...told, at: "2026-11-03T14:00:00.250Z", outcome: "failed", error: "Cube failed" },
    check: { triggered: null, row: null, asOf: null, sent: false },
  };

  /** Three alerts, and a routine that the first starts, as the changes before left them. */
  async function before(database: string) {
    const sql = connect(database);
    const copies = CHANGES.findIndex((change) =>
      change.some((one) => String(one).includes("FROM alert_run")),
    );
    await updateSchema(sql, CHANGES.slice(0, copies));
    await sql.query(`INSERT INTO alert (id, owner, name, note, query, check_sql, schedule, channel,
        options, app, state, paused_reason, created_at, updated_at)
      VALUES ('a', 'sam@acme.com', 'Low', 'Look', '{"measures":["orders.count"]}', 'SELECT 1',
          '0 9 * * *', 'email', '{"repeatEveryHours":72}', 'sales', 'active', NULL, '${at}', '${at}'),
        ('b', 'sam@acme.com', 'Once', NULL, '{"measures":["orders.count"]}', 'SELECT 1',
          '0 9 * * *', 'both', '{}', NULL, 'expired', NULL, '${at}', '${at}'),
        ('c', 'maya@acme.com', 'Off', NULL, '{"measures":["orders.count"]}', 'SELECT 1',
          '0 9 * * *', 'both', '{}', NULL, 'paused', 'Too many failures', '${at}', '${at}')`);
    await sql.query(`INSERT INTO alert_run (alert, at, outcome, check_row, error, sent, as_of)
      VALUES ('a', '2026-11-02T14:00:00Z', 'true', '{"value":3,"triggered":true}', NULL, true, '2026-11-02'),
        ('a', '2026-11-03T14:00:00.250Z', 'failed', NULL, 'Cube failed', false, NULL)`);
    const merged = CHANGES.findIndex((change) =>
      change.some((one) => String(one).includes("DROP TABLE IF EXISTS alert_run, alert")),
    );
    await updateSchema(sql, CHANGES.slice(0, merged));
    await sql.query(`INSERT INTO routine (id, owner, name, kind, prompt, delivery, conversation,
        state, created_at, updated_at, alert)
      VALUES ('r', 'sam@acme.com', 'Why', 'recurring', 'Why?', 'always', '7', 'active', '${at}', '${at}', 'a'),
        ('gone', 'sam@acme.com', 'Lost', 'recurring', 'Why?', 'always', '8', 'active', '${at}', '${at}', 'x')`);
    return sql;
  }

  it("is a routine with a check, which keeps its ID, its state and what it told", async () => {
    const sql = await before(ALERTS);
    await updateSchema(sql);
    const routines = withRuns(sqlRoutines(sql), sqlWork(sql));
    expect(await routines.get("a")).toEqual({
      ...{ id: "a", owner: "sam@acme.com", name: "Low", kind: "recurring" },
      check: {
        ...{ query: { measures: ["orders.count"] }, sql: "SELECT 1", channel: "email" },
        ...{ note: "Look", options: { repeatEveryHours: 72 }, app: "sales" },
      },
      ...{ schedule: "0 9 * * *", runAt: null, prompt: null, skill: null, skillInputs: {} },
      ...{ delivery: "always", conversation: null, grants: [], state: "active" },
      ...{ pausedReason: null, createdAt: "2026-11-01T00:00:00.000Z" },
      ...{ updatedAt: "2026-11-01T00:00:00.000Z", spendUsd: 0 },
      lastRun: { at: failed.at, outcome: "failed" },
    });
    expect(await routines.get("b")).toMatchObject({ state: "completed", check: { app: null } });
    expect(await routines.get("c")).toMatchObject({
      ...{ state: "paused", pausedReason: "Too many failures" },
    });
    expect(await routines.runs("a", { limit: 10 })).toEqual([failed, told]);
  });

  it("gives its check to a routine it started, which starts nothing for what is past", async () => {
    const sql = await before(STARTED);
    await updateSchema(sql);
    const work = sqlWork(sql);
    const routines = withRuns(sqlRoutines(sql), work);
    const watching = await routines.get("r");
    expect(watching).toMatchObject({
      ...{ state: "active", prompt: "Why?", conversation: "7", schedule: "0 9 * * *" },
      check: { sql: "SELECT 1", note: "Look" },
    });
    expect(await routines.runs("r", { limit: 10 })).toEqual([failed, told]);
    const now = new Date("2026-11-04T00:00:00Z");
    const since = new Date(watching?.updatedAt ?? 0);
    expect(await turnedTrue(work, "r", { since, now })).toBeUndefined();
    expect(await turnedTrue(work, "r", { since: new Date(at), now })).toBeDefined();
    expect(await routines.get("gone")).toMatchObject({
      ...{ state: "paused", pausedReason: "The alert that started it was removed." },
    });
  });

  it("goes on with a check that was running, and never repeats it", async () => {
    const sql = await before(GOING);
    await sql.query(`INSERT INTO run (id, task, input, person, asked_by, via, origin, state, due,
        change, passed, began, stuck, poked, tries, created)
      VALUES ('r_going', 'command:alert.run',
        '{"alert":"a","at":"2026-11-04T14:00:00.000Z","asked":true}', 'sam@acme.com',
        'sam@acme.com', 'person', 'alert:a', 'ready', '2026-11-04T14:00:00Z',
        false, true, false, false, false, 0, '2026-11-04T14:00:00Z')`);
    await updateSchema(sql);
    const work = sqlWork(sql);
    expect(await work.read("r_going")).toMatchObject({
      ...{ task: "command:routine.check", origin: "routine:a", state: "ready" },
      input: { routine: "a", at: "2026-11-04T14:00:00.000Z", manual: true },
    });
    expect(await goingChecks(work, "a")).toHaveLength(1);
    expect(await goingChecks(work, "r")).toHaveLength(0);
  });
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
  const auth = { secret: SECRET };
  const databaseUrl = urlOf(AI_KEYS);
  const migrate = storeMigration({ auth, databaseUrl, dataDir }, fail);
  await migrate?.();
  const stores = await postgresStores(databaseUrl, fail);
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
    const databaseUrl = urlOf(BRAND);
    await storeMigration({ databaseUrl, repoDir }, fail)?.();
    const stores = await postgresStores(databaseUrl, fail);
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

it("copies the events an older Dipper kept in events.yaml, once", async () => {
  const repoDir = await fixtureRepo();
  const before = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("DROP TABLE IF EXISTS content_authority")),
  );
  const migrated = async () => {
    const databaseUrl = urlOf(EVENTS);
    await storeMigration({ databaseUrl, repoDir }, fail)?.();
    const stores = await postgresStores(databaseUrl, fail);
    onTestFinished(async () => stores.close());
    return stores.events;
  };
  await updateSchema(connect(EVENTS), CHANGES.slice(0, before));
  const store = await migrated();
  const listed = (await store?.list()) ?? [];
  expect(listed.map(({ slug }) => slug)).toContain("bfcm-2025");
  // Running the migration again while events.yaml is still there never duplicates them.
  expect(((await (await migrated())?.list()) ?? []).length).toBe(listed.length);
});

it("copies events.yaml over the rows an event.export left in the database", async () => {
  const repoDir = await fixtureRepo();
  const databaseUrl = urlOf(EXPORTED);
  const sql = connect(EXPORTED);
  const before = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("DROP TABLE IF EXISTS content_authority")),
  );
  await updateSchema(sql, CHANGES.slice(0, before));
  // After an export the file held the events again: it went on changing, and these rows did not.
  const workspace = randomUUID();
  for (const slug of ["bfcm-2025", "removed-since"]) {
    const id = randomUUID();
    await sql.query(
      "INSERT INTO business_event (workspace, id, slug, version, removed) VALUES ($1, $2, $3, 1, false)",
      [workspace, id, slug],
    );
    await sql.query(
      `INSERT INTO business_event_revision
         (workspace, event, revision, slug, removed, body, reporter_email, reported_at, actor_email, at)
       VALUES ($1, $2, $3, $4, false, $5::jsonb, 'maya@acme.com', '2025-01-01', 'maya@acme.com', now())`,
      [
        ...[workspace, id, randomUUID(), slug],
        JSON.stringify({ type: "launch", title: "Old words", dates: { start: "2025-01-01" } }),
      ],
    );
  }
  await storeMigration({ databaseUrl, repoDir }, fail)?.();
  const stores = await postgresStores(databaseUrl, fail);
  onTestFinished(async () => stores.close());
  const listed = (await stores.events?.list()) ?? [];
  expect(listed.map(({ slug }) => slug)).toContain("bfcm-2025");
  expect(listed.map(({ slug }) => slug)).not.toContain("removed-since");
  expect(listed.map(({ body }) => body?.title)).not.toContain("Old words");
});
