// Routines the workspace owned go back to whoever handed them over (tables/changes.ts).
import { expect, it } from "bun:test";
import { testDatabases } from "../test/databases.ts";
import { sqlRoutines } from "../routines/sql.ts";
import { CHANGES } from "./changes.ts";
import { updateSchema } from "./update.ts";

const { connect } = testDatabases("schema_routine_owners");

it("returns each paused to its giver, stops its work and keeps nothing its chat held", async () => {
  const sql = connect("schema_routine_owners");
  const removal = CHANGES.findIndex((change) => change.join(" ").includes("DROP COLUMN workspace"));
  await updateSchema(sql, CHANGES.slice(0, removal));
  await sql.query(
    `INSERT INTO routine (id, owner, workspace, name, kind, schedule, prompt, delivery,
       conversation, state, created_at, updated_at)
     VALUES ('shared', 'routine:shared', '{"by":"sam@acme.com","lent":{"slack":"li@acme.com"}}',
       'Brief', 'recurring', '0 9 * * 1', 'Sum up.', 'always', 'c1', 'active', now(), now()),
       ('own', 'maya@acme.com', NULL, 'Own', 'recurring', '0 9 * * 1', 'Sum up.', 'always',
       'c2', 'active', now(), now())`,
  );
  await sql.query(
    `INSERT INTO routine_run (routine, at, outcome, summary, conversation)
     VALUES ('shared', now(), 'waiting', 'Margins fell.', 'c1'),
       ('own', now(), 'ran', 'Kept.', 'c2')`,
  );
  await sql.query(
    `INSERT INTO run (id, task, input, person, asked_by, via, state, change, passed, began,
       stuck, poked, tries, created, updated)
     SELECT id, 'command:x', '{}', person, person, 'clock', state, change, false, began,
       false, false, 0, now(), now()
     FROM (VALUES ('r_waits', 'routine:shared', 'waiting', false, false),
       ('r_cut', 'routine:shared', 'running', true, true),
       ('r_unknown', 'routine:shared', 'unknown', true, false),
       ('r_own', 'maya@acme.com', 'waiting', false, false)) AS v(id, person, state, change, began)`,
  );

  const body = { messages: [{ id: "r_waits", question: true, questionId: "q" }] };
  await sql.query("INSERT INTO inbox_thread VALUES ('routine-shared-ab', 1, $1)", [body]);
  await sql.query(
    `INSERT INTO inbox_member (thread, person, version, updated_at, summary, unread, done,
       needs_answer) VALUES ('routine-shared-ab', 'li@acme.com', 1, now(), '{}', true, false, true)`,
  );

  await updateSchema(sql);

  const notice = await sql.query(
    `SELECT t.body, m.needs_answer FROM inbox_thread t JOIN inbox_member m ON m.thread = t.id`,
  );
  expect(notice.rows).toEqual([
    { body: { messages: [{ id: "r_waits", question: false }] }, needs_answer: false },
  ]);

  const routines = sqlRoutines(sql);
  expect(await routines.get("shared")).toMatchObject({
    owner: "sam@acme.com",
    state: "paused",
    conversation: null,
  });
  expect((await routines.get("shared"))?.pausedReason).toContain("no longer owns routines");
  expect(await routines.get("own")).toMatchObject({ state: "active", conversation: "c2" });
  // Its revision still matches, so the owner can turn it on.
  const { updatedAt } = (await routines.get("shared")) ?? { updatedAt: "" };
  const on = { state: "active" as const, pausedReason: null, updatedAt };
  expect(await routines.setState("shared", on, updatedAt)).toBe(true);
  const runs = await sql.query("SELECT id, state FROM run ORDER BY id");
  expect(runs.rows).toEqual([
    { id: "r_cut", state: "unknown" },
    { id: "r_own", state: "waiting" },
    { id: "r_unknown", state: "unknown" },
    { id: "r_waits", state: "stopped" },
  ]);
  const history = await sql.query(
    "SELECT routine, outcome, summary, conversation FROM routine_run ORDER BY routine",
  );
  expect(history.rows).toEqual([
    { routine: "own", outcome: "ran", summary: "Kept.", conversation: "c2" },
    { routine: "shared", outcome: "skipped", summary: null, conversation: null },
  ]);
});
