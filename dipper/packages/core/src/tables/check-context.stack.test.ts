// A frozen, synthetic database from before the document migration. Nothing here uses a client stack.
import { expect, it } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newSubjectId } from "../repo/subject.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { clientRepo } from "../test/client-repo.ts";
import { storeMigration } from "../stores.ts";
import { CHANGES } from "./changes.ts";
import { updateSchema } from "./update.ts";
import type { Queries } from "../db/sql.ts";

const name = "context_check";
const { connect, urlOf } = testDatabases(name);
const older = CHANGES.findIndex((change) =>
  change.some((step) =>
    String(step).includes("business_event_revision ADD COLUMN IF NOT EXISTS document"),
  ),
);

const workspace = newSubjectId();

async function fill(tx: Queries) {
  const person = newSubjectId(),
    note = newSubjectId();
  await tx.query("INSERT INTO note (workspace,id,version) VALUES ($1,$2,1)", [workspace, note]);
  for (const body of [
    { text: "Private draft." },
    { text: "Hidden words.", effective: { from: "2026-04-01", to: "2026-03-01" } },
    { text: 42 },
    { document: "bad private header" },
  ]) {
    await tx.query(
      `INSERT INTO note_revision(workspace,note,id,person,email,at,body) VALUES ($1,$2,$3,$4,'hidden@example.com',now(),$5::jsonb)`,
      [workspace, note, newSubjectId(), person, JSON.stringify(body)],
    );
  }
  const event = newSubjectId();
  await tx.query("INSERT INTO business_event (id,slug,version) VALUES ($1,'private-event',1)", [
    event,
  ]);
  await tx.query(
    `INSERT INTO business_event_revision (event,revision,slug,body,reporter_email,reported_at,actor_email,at)
    VALUES ($1,$2,'private-event',$3::jsonb,'hidden@example.com','2026-01-01','hidden@example.com',now())`,
    [
      event,
      newSubjectId(),
      JSON.stringify({ title: "Closed", type: "launch", dates: { start: "2026-02-30" } }),
    ],
  );
  await tx.query("INSERT INTO brand_context VALUES (1,'   ',NULL,now())");
  await tx.query(
    `INSERT INTO personal_preference (workspace,person,category,value,revision,updated_at) VALUES ($1,$2,'private-category',' ',1,now())`,
    [workspace, person],
  );
  await tx.query(
    `INSERT INTO personal_preference_revision (workspace,person,category,revision,action,value,at) VALUES ($1,$2,'private-category',1,'added',' ',now())`,
    [workspace, person],
  );
}

it("checks old and current schemas without writing, reporting counts without a single private field", async () => {
  const sql = connect(name);
  const repoDir = await clientRepo(true);
  const access = join(repoDir, "access.yaml");
  await writeFile(access, `workspaceId: ${workspace}\n${await readFile(access, "utf8")}`);
  const migrate = storeMigration({ databaseUrl: urlOf(name), repoDir }, fail);
  expect(await migrate?.("context")).toEqual({
    from: 0,
    to: 0,
    context: { checked: 0, issues: [] },
  });
  expect((await sql.query("SELECT to_regclass('schema_version') AS made")).rows).toEqual([
    { made: null },
  ]);
  expect(older).toBeGreaterThan(0);
  await updateSchema(sql, CHANGES.slice(0, older));
  await fill(sql);
  const first = await migrate?.("context");
  expect(first).toEqual({
    from: older,
    to: older,
    context: {
      checked: 8,
      issues: [
        { kind: "brand", code: "blank_words", count: 1 },
        { kind: "event", code: "bad_date", count: 1 },
        { kind: "note", code: "bad_shape", count: 1 },
        { kind: "note", code: "end_before_start", count: 1 },
        { kind: "note", code: "title_derived", count: 1 },
        { kind: "note", code: "unreadable_document", count: 1 },
        { kind: "preference", code: "blank_words", count: 2 },
      ],
    },
  });
  expect(await migrate?.("context")).toEqual(first);
  expect(await migrate?.()).toEqual({ from: older, to: CHANGES.length });
  // The brand context is a note by now, with the same trouble.
  const issues = (first?.context?.issues ?? []).map((issue) =>
    issue.kind === "brand" ? { ...issue, kind: "note" as const } : issue,
  );
  expect((await migrate?.("context"))?.context).toEqual({
    checked: 8,
    issues: issues.toSorted((left, right) =>
      `${left.kind}:${left.code}`.localeCompare(`${right.kind}:${right.code}`, "en"),
    ),
  });
});
