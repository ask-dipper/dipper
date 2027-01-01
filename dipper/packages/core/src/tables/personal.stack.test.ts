// What the update that removes personal preferences and suggestions erases on this run's Postgres,
// and what it leaves (concept/privacy-and-retention.md).
import { expect, it } from "bun:test";
import { sqlInbox } from "../inbox/sql.ts";
import { newSubjectId } from "../repo/subject.ts";
import { testDatabases } from "../test/databases.ts";
import { CHANGES } from "./changes.ts";
import { ERASE_PERSONAL } from "./personal.ts";
import { updateSchema } from "./update.ts";

const NAME = "erased_personal";
const { connect } = testDatabases(NAME);
const AT = "2027-01-01T00:00:00.000Z";
const SECRET = "Look at the US store";

/** A command call as chat keeps it, with its input as JSON text. */
const call = (command: string) => ({ command, input: JSON.stringify({ value: SECRET }) });
const WORK = [
  ["r_remember", "command:chat.call", { call: call("memory.learn") }],
  ["r_choose", "command:one", call("discovery.consent.set")],
  ["r_set", "command:chat.allowed", { calls: [call("memory.edit"), call("memory.forget")] }],
  ["r_mixed", "command:chat.allowed", { calls: [call("memory.edit"), call("note.create")] }],
  ["r_note", "command:chat.call", { call: call("note.create") }],
] as const;

const TABLES = [
  "personal_preference",
  "personal_preference_revision",
  "personal_preference_block",
  "personal_consent",
  "pattern_suggestion",
  "routine_suggestion",
];

it("erases preferences, choices and findings for everyone, and nothing of another feature", async () => {
  const sql = connect(NAME);
  await updateSchema(sql, CHANGES.slice(0, CHANGES.indexOf(ERASE_PERSONAL)));
  const [workspace, person, other] = [newSubjectId(), newSubjectId(), newSubjectId()];
  for (const each of [person, other]) {
    for (const text of [
      `INSERT INTO personal_preference (workspace, person, category, value, revision, updated_at)
       VALUES ($1, $2, 'store', 'US store', 1, $3)`,
      `INSERT INTO personal_preference_revision
         (workspace, person, category, revision, action, value, at)
       VALUES ($1, $2, 'store', 1, 'added', 'US store', $3)`,
      `INSERT INTO personal_preference_block (workspace, person, category, blocked_at)
       VALUES ($1, $2, 'warehouse', $3)`,
      `INSERT INTO personal_consent (workspace, person, memory_enabled, memory_decided_at)
       VALUES ($1, $2, true, $3)`,
      `INSERT INTO pattern_suggestion (workspace, person, pattern_key, kind, dates, detected_at)
       VALUES ($1, $2, 'analysis:1', 'routine', '[]', $3)`,
    ]) {
      await sql.query(text, [workspace, each, AT]);
    }
  }
  await sql.query(
    `INSERT INTO schedule_pass (pass, started_at) VALUES ('suggestions', $1), ('checks', $1)`,
    [AT],
  );
  for (const [id, task, input] of WORK) {
    await sql.query(
      `INSERT INTO run (id, task, input, person, asked_by, via, state, change, passed, began,
         stuck, poked, tries, created, updated, result)
       VALUES ($1, $2, $3::jsonb, 'sam@acme.com', 'sam@acme.com', 'agent', 'waiting', true,
         false, false, false, false, 0, $4, $4, '"kept"')`,
      [id, task, JSON.stringify(input), AT],
    );
    await sql.query(
      `INSERT INTO action_log (run, task, person, via, at, what, shown, because)
       VALUES ($1, $2, 'sam@acme.com', 'agent', $3, 'agreed', $4, $4)`,
      [id, task, AT, SECRET],
    );
  }
  const inbox = sqlInbox(sql);
  const item = { updatedAt: AT, version: 1, starter: "sam@acme.com" };
  const words = { at: AT, author: "Dipper", text: "Open this to see it." };
  await inbox.save({
    ...{ ...item, id: "suggestion-1", source: "suggestion", subject: "A suggestion for you" },
    messages: [{ id: "suggestion-1", ...words }],
  });
  await inbox.save({
    ...{ ...item, id: "news-1", source: "news", subject: "New" },
    messages: [{ id: "news-1", ...words }],
  });

  await updateSchema(sql);

  for (const table of TABLES) {
    const { rows } = await sql.query("SELECT to_regclass($1) AS kept", [table]);
    expect(rows).toEqual([{ kept: null }]);
  }
  expect((await sql.query("SELECT pass FROM schedule_pass")).rows).toEqual([{ pass: "checks" }]);
  const runs = await sql.query("SELECT id, input, state, result FROM run ORDER BY seq");
  const stopped = { input: null, state: "stopped", result: null };
  expect(runs.rows).toEqual([
    { id: "r_remember", ...stopped },
    { id: "r_choose", ...stopped },
    { id: "r_set", ...stopped },
    {
      id: "r_mixed",
      input: { calls: [{ command: "memory.edit", input: "{}" }, call("note.create")] },
      state: "waiting",
      result: "kept",
    },
    { id: "r_note", input: { call: call("note.create") }, state: "waiting", result: "kept" },
  ]);
  const log = await sql.query("SELECT run, shown, because FROM action_log ORDER BY seq");
  expect(log.rows).toEqual([
    ...["r_remember", "r_choose", "r_set"].map((run) => ({ run, shown: null, because: null })),
    ...["r_mixed", "r_note"].map((run) => ({ run, shown: SECRET, because: SECRET })),
  ]);
  // The suggestion's item stays and is never shown, counted or opened.
  expect((await sql.query("SELECT id FROM inbox_thread ORDER BY id")).rows).toEqual([
    { id: "news-1" },
    { id: "suggestion-1" },
  ]);
  expect(await inbox.count("sam@acme.com")).toBe(1);
  expect((await inbox.list("sam@acme.com")).map(({ id }) => id)).toEqual(["news-1"]);
  expect(await inbox.get("sam@acme.com", "suggestion-1")).toBeUndefined();
});
