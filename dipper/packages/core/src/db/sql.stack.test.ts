// All Postgres-backed stores tested together against their own database on this run's Postgres.
import { memoryApprovals, sqlApprovals } from "../connections/approvals.ts";
import { expect, it, onTestFinished } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { playRoutines, ROUTINE_ANSWERS } from "../routines/scenario.ts";
import { sqlRoutines } from "../routines/sql.ts";
import { sqlWork } from "../kernel/sql.ts";
import { memoryFeedback, sqlFeedback, type FeedbackStore } from "../feedback/feedback.ts";
import { memoryHomeDesks, sqlHomeDesks } from "../home/desk-store.ts";
import { LEDGER_ANSWERS, playLedger } from "../usage/ledger-scenario.ts";
import { memoryUsage } from "../usage/memory.ts";
import { playScenario, SCENARIO_TOTALS } from "../usage/scenario.ts";
import { readTotals, sqlLedger, sqlUsage } from "../usage/sql.ts";
import { memoryAudit } from "../usage/audit.ts";
import { sqlAudit } from "../usage/audit-sql.ts";
import { memoryMcpChoices, sqlMcpChoices } from "../mcp/choices.ts";
import { memoryKeychain, sqlKeychain } from "../keychain/store.ts";
import {
  playDesks,
  CUSTOM_RECORD_ANSWERS,
  playCustomRecords,
  playChoices,
  playChanges,
  playFluency,
  playApprovals,
  playPreferences,
  PREFERENCE_ANSWERS,
  playMcpChoices,
  playKeychain,
  playPins,
  playRanges,
} from "../test/store-scenarios.ts";
import { sqlCustomState } from "../apps/custom/state-sql.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import { memoryFluency, sqlFluency } from "../access/fluency.ts";
import { memoryNewsSent, sqlNewsSent } from "../home/news-sent.ts";
import { PASS_ANSWERS, playPasses } from "../schedule/pass-scenario.ts";
import { sqlPasses } from "../schedule/pass-sql.ts";
import { postgresStores, storeMigration } from "../stores.ts";
import { CHANGES } from "../tables/changes.ts";
import { updateSchema } from "../tables/update.ts";
import { fail, testDatabases } from "../test/databases.ts";

const DATABASE = "dipper_usage_test";
const UPGRADED = "dipper_ledger_upgrade_test";
const MIGRATED = "dipper_migrate_test";
const databases = testDatabases(DATABASE, UPGRADED, MIGRATED);
const DATABASE_URL = databases.urlOf(DATABASE);
const connect = () => databases.connect(DATABASE);

it("doesn't make tables for a command, and won't open where nothing made them", async () => {
  expect((await rejectionOf(postgresStores(DATABASE_URL, fail))).message).toMatch(
    /no tables yet\. Run stack\.migrate/,
  );
  const { rows } = await connect().query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  expect(rows).toEqual([]);
});

it("makes its tables for stack.migrate before any server started, and only once", async () => {
  const databaseUrl = databases.urlOf(MIGRATED);
  const migrate = storeMigration({ databaseUrl }, fail);
  const newest = CHANGES.length;
  expect(await migrate?.()).toEqual({ from: 0, to: newest });
  expect(await migrate?.()).toEqual({ from: newest, to: newest });
  await (await postgresStores(databaseUrl, fail)).close();
  expect(storeMigration({}, fail)).toBeUndefined();
});

it("makes its tables as the web server starts, and opens again over the same tables", async () => {
  const first = await postgresStores(DATABASE_URL, fail, { makeTables: true });
  await first.close();
  const second = await postgresStores(DATABASE_URL, fail, { makeTables: true });
  await second.close();
  // A command opens them without making them.
  const command = await postgresStores(DATABASE_URL, fail);
  await command.close();
  const { rows } = await connect().query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name IN ('usage_event', 'usage_daily', 'home_desk')
     ORDER BY table_name, ordinal_position`,
  );
  expect(rows).toEqual(
    [
      ["home_desk", "person"],
      ["home_desk", "version"],
      ["home_desk", "data"],
      // The totals name nobody.
      ["usage_daily", "day"],
      ["usage_daily", "command"],
      ["usage_daily", "surface"],
      ["usage_daily", "app"],
      ["usage_daily", "calls"],
      ["usage_daily", "failures"],
      ["usage_daily", "people"],
      ["usage_daily", "requests"],
      // An event has no column for arguments, results, or text.
      ["usage_event", "id"],
      ["usage_event", "at"],
      ["usage_event", "command"],
      ["usage_event", "person"],
      ["usage_event", "surface"],
      ["usage_event", "app"],
      ["usage_event", "ms"],
      ["usage_event", "ok"],
      ["usage_event", "activity"],
    ].map(([table_name, column_name]) => ({ table_name, column_name })),
  );
});

it("keeps each person's choice of Home's metrics as the store in memory does", async () => {
  const sql = connect();
  await sql.query("TRUNCATE home_desk");
  expect(await playChoices(sqlHomeDesks(sql))).toEqual(await playChoices(memoryHomeDesks()));
});

it("keeps each person's dates for Home as the store in memory does", async () => {
  const sql = connect();
  await sql.query("TRUNCATE home_desk");
  expect(await playRanges(sqlHomeDesks(sql))).toEqual(await playRanges(memoryHomeDesks()));
});

it("keeps, copies, and restores a custom app's draft records as the store in memory does", async () => {
  const kept = await playCustomRecords(sqlCustomState(connect()));
  expect(kept).toMatchObject(CUSTOM_RECORD_ANSWERS);
  expect(kept).toEqual(await playCustomRecords(memoryCustomState()));
});

it("keeps how technical Dipper talks with each person as the store in memory does", async () => {
  const sql = connect();
  await sql.query("TRUNCATE person_fluency");
  const kept = await playFluency(sqlFluency(sql));
  expect(kept).toEqual(await playFluency(memoryFluency()));
  expect(kept).toEqual({ sam: "technical", maya: undefined });
});

it("takes a custom app's preferences from someone who left as the store in memory does", async () => {
  const sql = connect();
  await sql.query("TRUNCATE custom_apps.preference, custom_apps.record");
  expect(await playPreferences(sqlCustomState(sql))).toEqual(PREFERENCE_ANSWERS);
});

it("keeps settings, sign-ins, and keys for MCP servers as the stores in memory do", async () => {
  const sql = connect();
  await sql.query("TRUNCATE mcp_choice, mcp_vault");
  expect(await playMcpChoices(sqlMcpChoices(sql))).toEqual(
    await playMcpChoices(memoryMcpChoices()),
  );
  expect(await playKeychain(sqlKeychain(sql))).toEqual(await playKeychain(memoryKeychain()));
});

it("keeps which functions run without asking as the store in memory does", async () => {
  const sql = connect();
  await sql.query("TRUNCATE function_approval");
  expect(await playApprovals(sqlApprovals(sql))).toEqual(await playApprovals(memoryApprovals()));
});

it("keeps what functions changed in other tools as the store in memory does", async () => {
  const sql = connect();
  await sql.query("TRUNCATE action_log");
  const kept = await playChanges(sqlAudit(sql));
  expect(kept).toEqual(await playChanges(memoryAudit()));
  expect(kept).toMatchObject({
    latest: [
      { id: "d", service: "mcp", function: null, state: "unknown" },
      { id: "c", service: "connection", state: "failed", status: 404 },
      { id: "b", state: "unknown" },
    ],
    ads: [{ id: "c" }, { id: "a" }],
    cleared: 1,
    again: 0,
    left: [
      { id: "d" },
      { id: "c" },
      { id: "b" },
      { id: "a", function: "workspace.pause", request: null },
    ],
    actions: [],
  });
});

it("answers as the stores in memory do: opens, a rerun, a late call, a skipped night, and pins", async () => {
  const sql = connect();
  await sql.query("TRUNCATE usage_event, usage_daily, home_desk");
  // The daily totals are read straight from Postgres. Memory keeps none.
  const inPostgres = await playScenario(sqlUsage(sql), async (from, to) =>
    readTotals(sql, from, to),
  );
  expect(inPostgres.hubs).toEqual([{ id: "operations", openedAt: "2026-11-18T07:30:00.000Z" }]);
  expect(inPostgres).toEqual({
    ...(await playScenario(memoryUsage())),
    ...SCENARIO_TOTALS,
  });
  expect(await playPins(sqlHomeDesks(sql))).toEqual(await playPins(memoryHomeDesks()));
  // The last rollup, on 2026-11-20, dropped the events of the days before 2026-08-22, and kept
  // every name younger than that.
  const { rows } = await sql.query(
    `SELECT count(*)::int AS events, to_char(min(at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS oldest
     FROM usage_event`,
  );
  expect(rows).toEqual([{ events: 14, oldest: "2026-11-16" }]);
});

it("records through the log without the caller waiting, and reads the opened app back", async () => {
  const stores = await postgresStores(DATABASE_URL, fail);
  onTestFinished(stores.close);
  stores.usage.record({
    at: "2026-11-18T09:00:00.000Z",
    command: "app.get",
    person: "pat@acme.com",
    surface: "web",
    app: "weekly-sales",
    ms: 12.6,
    ok: true,
  });
  await stores.settled();
  expect(await stores.usage.opened("pat@acme.com", "2026-11-01T00:00:00.000Z")).toEqual([
    { id: "weekly-sales", openedAt: "2026-11-18T09:00:00.000Z" },
  ]);
});

it("writes events recorded together in one go, and loses only the one Postgres refuses", async () => {
  const sql = connect();
  await sql.query("TRUNCATE usage_event");
  const reported: unknown[] = [];
  const stores = await postgresStores(DATABASE_URL, (error) => reported.push(error));
  onTestFinished(stores.close);
  const record = (command: string, app: string | null): void => {
    const at = "2026-11-18T09:00:00.000Z";
    stores.usage.record({ at, command, person: "o'pat,{}", surface: "web", app, ms: 1, ok: true });
  };
  record("first", null);
  record("second", 'a "quoted" {app}');
  // Postgres keeps no zero character in text.
  record("bad\0", null);
  record("last", "NULL");
  await stores.settled();
  expect(reported).toHaveLength(1);
  const { rows } = await sql.query("SELECT command, person, app FROM usage_event ORDER BY id");
  expect(rows).toEqual([
    { command: "first", person: "o'pat,{}", app: null },
    { command: "second", person: "o'pat,{}", app: 'a "quoted" {app}' },
    { command: "last", person: "o'pat,{}", app: "NULL" },
  ]);
});

it("keeps the usage ledger as memory does, with no column for what was said", async () => {
  const sql = connect();
  await sql.query("TRUNCATE usage_ledger");
  expect(await playLedger(sqlLedger(sql))).toEqual(LEDGER_ANSWERS);
  const { rows } = await sql.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'usage_ledger' ORDER BY ordinal_position`,
  );
  expect(rows.map((row) => JSON.stringify(row))).toEqual(
    [
      "id",
      "at",
      "month",
      "person",
      "surface",
      "conversation",
      "model",
      "input_tokens",
      "output_tokens",
      "cache_read_tokens",
      "cache_write_tokens",
      "cost_usd",
      "host_key",
    ].map((column_name) => JSON.stringify({ column_name })),
  );
});

it("books records from two processes one after another, so each crossing is seen once", async () => {
  const one = sqlLedger(connect());
  const other = sqlLedger(connect());
  await connect().query("TRUNCATE usage_ledger");
  expect(one.lasts).toBe(true);
  const row = (costUsd: number) => ({
    at: "2026-11-18T14:00:00.000Z",
    month: "2026-11",
    person: "sam@acme.com",
    surface: "chat" as const,
    conversation: `c-${String(costUsd)}`,
    model: "fireworks/deepseek-v4",
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd,
    hostKey: costUsd % 2 === 0,
  });
  const costs = Array.from({ length: 12 }, (_, index) => index + 1);
  const booked = await Promise.all(
    costs.map(async (cost) => (cost % 2 === 0 ? one : other).book([row(cost), row(cost)])),
  );
  const inOrder = booked.toSorted((a, b) => a.before - b.before);
  expect(inOrder[0]?.before).toBe(0);
  expect(inOrder.slice(1).map(({ before }) => before)).toEqual(
    inOrder.slice(0, -1).map(({ after }) => after),
  );
  expect(inOrder.at(-1)?.after).toBe(156);
  // The host's part is seen one after another too: the even costs, each booked twice.
  expect(inOrder.at(-1)?.host.after).toBe(84);
  expect(inOrder.slice(1).map(({ host }) => host.before)).toEqual(
    inOrder.slice(0, -1).map(({ host }) => host.after),
  );
  // Someone else's spend counts for everyone, and not for the person whose record it is.
  expect(await one.book([{ ...row(4), person: "maya@acme.com" }])).toEqual({
    before: 156,
    after: 160,
    host: { before: 84, after: 88 },
    person: { before: 0, after: 4 },
  });
  expect((await one.book([row(1)])).person).toEqual({ before: 156, after: 157 });
  expect((await rejectionOf(one.book([row(1), { ...row(1), month: "2026-10" }]))).message).toMatch(
    /one month/,
  );
});

it("counts earlier use as the host's when it updates a ledger from before the column", async () => {
  const sql = databases.connect(UPGRADED);
  const before = CHANGES.findIndex((change) => change.join(" ").includes("host_key"));
  await updateSchema(sql, CHANGES.slice(0, before));
  await sql.query(
    `INSERT INTO usage_ledger (at, month, person, surface, conversation, model,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
     VALUES ('2026-11-02T10:00:00Z', '2026-11', 'sam@acme.com', 'chat', 'c-1', 'test/model', 1, 1, 0, 0, 7)`,
  );
  await updateSchema(sql);
  // The change made again counts nothing twice, even on a database that lost count of its changes.
  await sql.query(`UPDATE schema_version SET version = ${String(before)}`);
  await updateSchema(sql, CHANGES.slice(0, before + 1));
  expect(await sqlLedger(sql).hostSpend("2026-11")).toBe(7);
  expect(await sqlLedger(sql).conversation("c-1")).toMatchObject({ "test/model": { costUsd: 7 } });
});

/** Two people rate answers, and one changes their mind. Returns what each then reads back. */
async function playFeedback(store: FeedbackStore) {
  const up = {
    at: "2026-11-11T15:00:00.000Z",
    person: "sam@acme.com",
    conversation: "c1",
    answer: 2,
    rating: "up" as const,
    comment: null,
  };
  await store.rate(up);
  await store.rate({ ...up, answer: 0, rating: "down", comment: "Wrong week." });
  await store.rate({ ...up, rating: "down", comment: "On second thought." });
  await store.rate({ ...up, person: "maya@acme.com" });
  await store.rate({ ...up, conversation: "c2" });
  await store.rate({ ...up, at: "2026-11-12T09:00:00.000Z", conversation: "c3" });
  return {
    review: await store.review("2026-11-12T00:00:00.000Z"),
    sam: await store.rated("sam@acme.com", "c1"),
    maya: await store.rated("maya@acme.com", "c1"),
    nobody: await store.rated("pat@acme.com", "c1"),
  };
}

it("keeps feedback as memory does, pointing at the conversation without its words", async () => {
  const sql = connect();
  await sql.query("TRUNCATE chat_feedback");
  const inPostgres = await playFeedback(sqlFeedback(sql));
  expect(inPostgres).toEqual(await playFeedback(memoryFeedback()));
  expect(inPostgres.sam).toEqual([
    { answer: 0, rating: "down" },
    { answer: 2, rating: "down" },
  ]);
  expect(inPostgres.review).toHaveLength(1);
  const { rows } = await sql.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'chat_feedback' ORDER BY ordinal_position`,
  );
  expect(rows.map((row) => JSON.stringify(row))).toEqual(
    ["person", "conversation", "answer", "rating", "comment", "at"].map((column_name) =>
      JSON.stringify({ column_name }),
    ),
  );
});

it("keeps routines and their runs as memory does", async () => {
  const sql = connect();
  expect(await playRoutines(sqlRoutines(sql), sqlWork(sql))).toEqual(ROUTINE_ANSWERS);
});

it("keeps the scheduled passes and their leases as memory does", async () => {
  expect(await playPasses(sqlPasses(connect()))).toEqual(PASS_ANSWERS);
});

it("keeps which news was sent as memory does", async () => {
  for (const news of [memoryNewsSent(), sqlNewsSent(connect())]) {
    expect(await news.list()).toEqual([]);
    await news.add(["one", "two"]);
    await news.add(["two", "three"]);
    expect((await news.list()).toSorted()).toEqual(["one", "three", "two"]);
  }
});

it("checks desktop versions like the memory store", async () => {
  const sql = connect();
  await sql.query("TRUNCATE home_desk");
  expect(await playDesks(sqlHomeDesks(sql))).toEqual(await playDesks(memoryHomeDesks()));
});
