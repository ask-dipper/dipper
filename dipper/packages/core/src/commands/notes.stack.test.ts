// Notes in the real Postgres, opened as the web server and the CLI open it.
import { expect, it, onTestFinished } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { OpenStores } from "../store-types.ts";
import { postgresStores, storeMigration } from "../stores.ts";
import { CHANGES } from "../tables/changes.ts";
import { updateSchema } from "../tables/update.ts";
import { sqlNotes } from "../notes/sql.ts";
import { newSubjectId } from "../repo/subject.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { resetCube } from "../test/metric-repo.ts";
import { noteCases } from "../test/note-cases.ts";

const CASES = "note_cases";
const OLDER = "note_older";
const KEEPS = "note_keeps";
const databases = testDatabases(CASES, OLDER, KEEPS);
const fake = fakeCube(resetCube);

/** Every case has its own workspace in one database, which is also what keeps them apart. */
async function open(): Promise<OpenStores> {
  const stores = await postgresStores(databases.urlOf(CASES), fail, { makeTables: true });
  onTestFinished(stores.close);
  await databases.connect(CASES).query("TRUNCATE audit_action");
  return stores;
}

noteCases(fake, open);

/** The schema stage 1 of the kernel shipped with. */
const STAGE_ONE = CHANGES.findIndex((change) =>
  change.some((step) => typeof step === "string" && step.includes("TABLE IF NOT EXISTS note ")),
);

it("adds its tables to a database stage 1 made, keeping what it holds", async () => {
  const sql = databases.connect(OLDER);
  expect(STAGE_ONE).toBe(CHANGES.length - 1);
  await updateSchema(sql, CHANGES.slice(0, STAGE_ONE));
  const kept = ["op", "app.publish", "sam@acme.com", "cli", "2026-11-18T14:00:00.000Z"];
  await sql.query(
    "INSERT INTO audit_action (operation,command,person,surface,at) VALUES ($1,$2,$3,$4,$5)",
    kept,
  );
  const databaseUrl = databases.urlOf(OLDER);
  expect((await rejectionOf(postgresStores(databaseUrl, fail))).message).toContain("stack.migrate");
  const migrate = storeMigration({ auth: { secret: "s".repeat(32), databaseUrl } }, fail);
  expect(await migrate?.()).toEqual({ from: STAGE_ONE, to: CHANGES.length });
  expect(await migrate?.()).toEqual({ from: CHANGES.length, to: CHANGES.length });
  const stores = await postgresStores(databaseUrl, fail);
  onTestFinished(stores.close);
  expect(await stores.audit?.list({})).toMatchObject([{ operation: "op" }]);
  expect(await stores.notes?.find(newSubjectId(), {})).toEqual([]);
});

it("lets one of two saves through, all of it or none, and never rewrites a revision", async () => {
  await updateSchema(databases.connect(KEEPS));
  const [one, two] = [databases.connect(KEEPS), databases.connect(KEEPS)];
  const [left, right] = [sqlNotes(one), sqlNotes(two)];
  const workspace = newSubjectId();
  const by = { person: newSubjectId(), email: "sam@acme.com", at: "2026-11-18T14:00:00.000Z" };
  const revision = (text: string) => ({ id: newSubjectId(), ...by, base: null, body: { text } });
  const subjects = [{ kind: "workspace" as const, id: workspace }];
  const note = { id: newSubjectId(), subjects, version: 0 };
  const first = revision("One.");
  expect(await left.save(workspace, { note, revision: first })).toBe(true);
  expect(await left.save(workspace, { note, revision: revision("Again.") })).toBe(false);
  const next = { ...note, version: 1 };
  const saves = await Promise.all(
    [left, right].map(async (store, index) =>
      store.save(workspace, { note: next, revision: revision(`Two ${String(index)}.`) }),
    ),
  );
  expect(saves.filter((saved) => saved)).toHaveLength(1);
  // Another workspace can neither read nor change it, even with its exact ID and version.
  const other = newSubjectId();
  const latest = { note: { ...note, version: 2 }, revision: revision("Theirs.") };
  expect(await right.save(other, latest)).toBe(false);
  expect(await right.find(other, { ids: [note.id] })).toEqual([]);
  // A failure late in a save takes the whole of it back.
  await rejectionOf(right.save(workspace, { ...latest, revision: first }));
  const [found] = await left.find(workspace, { ids: [note.id] });
  expect(found).toMatchObject({ version: 2, subjects });
  expect(found?.revisions).toHaveLength(2);
  for (const change of [
    "UPDATE note_revision SET email = 'li@acme.com'",
    "UPDATE note_revision SET person = gen_random_uuid()",
    `UPDATE note_revision SET body = '{"text":"No."}'::jsonb`,
    "DELETE FROM note_revision",
    "UPDATE note_subject SET id = gen_random_uuid()",
    "DELETE FROM note_subject",
    "UPDATE note SET workspace = gen_random_uuid()",
    "DELETE FROM note",
  ]) {
    expect((await rejectionOf(one.query(change))).message).toContain("never changed");
  }
  expect(await left.find(workspace, { ids: [note.id] })).toEqual(found ? [found] : []);
});
