// The brand context's move into an ordinary note, on this run's Postgres (moveBrandToNote).
import { describe, expect, it, onTestFinished } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { sqlNotes } from "../notes/sql.ts";
import { alwaysContextForModel, runCommand } from "../registry.ts";
import { memoryStores, postgresStores, storeMigration } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { resetCube } from "../test/metric-repo.ts";
import { ANA, CHAT, MAYA, MISSING, noteRepo, view, workspaceOf } from "../test/note-cases.ts";
import { CHANGES } from "./changes.ts";
import { updateSchema } from "./update.ts";

/** An admin in no group, who wrote none of it. */
const NIA = "nia@acme.com";
const OMAR = "omar@acme.com";
const BRAND = "brand_note";
const BRAND_FILE = "brand_note_file";
const BRAND_NONE = "brand_note_none";
const BRAND_LOST = "brand_note_lost";
const BRAND_OTHER = "brand_note_other";
const READERS = "brand_note_readers";
const { connect, urlOf } = testDatabases(
  READERS,
  BRAND,
  BRAND_FILE,
  BRAND_NONE,
  BRAND_LOST,
  BRAND_OTHER,
);

const Names = Type.Array(Type.Object({ name: Type.String() }));
const retired = CHANGES.findIndex((change) => change.includes("DROP TABLE brand_context"));

/** The one note in a list, which the move made. */
function only<T>(notes: readonly T[]): T {
  const [note] = notes;
  if (note === undefined || notes.length > 1) {
    throw new Error(`Expected one note, not ${String(notes.length)}.`);
  }
  return note;
}

describe("the brand context", () => {
  const WORKSPACE = "11111111-1111-4111-8111-111111111111";
  const MAYA_ID = "22222222-2222-4222-8222-222222222222";
  const made = CHANGES.findIndex((change) =>
    change.some((one) => String(one).includes("TABLE IF NOT EXISTS brand_context")),
  );
  const versionIn = async (database: string) =>
    (await connect(database).query("SELECT version FROM schema_version")).rows;
  const tableIn = async (database: string) =>
    (await connect(database).query("SELECT to_regclass('brand_context')::text AS made")).rows;

  /** A client repo with this context.md, whose access.yaml names the workspace, or doesn't yet. */
  async function repoWith(contextMd: string, workspace?: string): Promise<string> {
    const repoDir = await fixtureRepo();
    // Terms become notes too (term-notes.stack.test.ts).
    await rm(join(repoDir, "terms"), { recursive: true });
    await writeFile(join(repoDir, "context.md"), contextMd);
    const file = join(repoDir, "access.yaml");
    const access = (await readFile(file, "utf8")).replace(/^workspaceId:.*\n/mu, "");
    const known = access.replace(
      "{ email: maya@acme.com,",
      `{ id: ${MAYA_ID}, email: maya@acme.com,`,
    );
    await writeFile(file, workspace === undefined ? access : `workspaceId: ${workspace}\n${known}`);
    return repoDir;
  }

  async function notesIn(database: string, repoDir: string) {
    await storeMigration({ databaseUrl: urlOf(database), repoDir }, fail)?.();
    return sqlNotes(connect(database)).find(WORKSPACE, {});
  }

  it("becomes a note from an older Dipper's file, once", async () => {
    await updateSchema(connect(BRAND_FILE), CHANGES.slice(0, made));
    const repoDir = await repoWith("From the file.\n", WORKSPACE);
    const notes = await notesIn(BRAND_FILE, repoDir);
    expect(notes).toMatchObject([
      {
        version: 1,
        subjects: [{ kind: "workspace", id: WORKSPACE }],
        revisions: [
          {
            ...{ email: "unknown", base: null },
            body: { title: "Brand context", text: "From the file.\n", activation: "always" },
          },
        ],
        actions: [{ what: "published", email: "unknown", operation: "brand_context:1" }],
      },
    ]);
    expect(await notesIn(BRAND_FILE, repoDir)).toEqual(notes);
  });

  it("keeps every version, the older ones for admins, and leaves no other copy", async () => {
    const sql = connect(BRAND);
    await updateSchema(sql, CHANGES.slice(0, retired));
    const document =
      "---\ntype: brand\ntitle: About Acme\ntopics:\n  - Voice\naliases:\n  - Acme\n---\n\r\nTents.  \n";
    await sql.query(
      `INSERT INTO brand_context (version, text, person, at, document) VALUES
        (1, $1, 'gone@acme.com', '2026-01-01T00:00:00.123Z', NULL),
        (2, 'Second.', 'Maya@acme.com', '2026-02-01', NULL),
        (3, '', 'gone@acme.com', '2026-03-01', $2)`,
      ["---\nnot: a header\n---\nWe sell tents.\n", document],
    );
    const note = only(await notesIn(BRAND, await repoWith("Ignored.\n", WORKSPACE)));
    expect(note.version).toBe(3);
    const [first, second] = note.revisions;
    const audience = { admins: true } as const;
    expect(note.revisions).toMatchObject([
      { email: "gone@acme.com", at: "2026-01-01T00:00:00.123Z", base: null },
      { email: "Maya@acme.com", person: MAYA_ID, base: first?.id },
      { email: "gone@acme.com", person: first?.person, base: second?.id },
    ]);
    expect(note.revisions.map(({ body }) => body)).toEqual([
      { title: "Brand context", text: "---\nnot: a header\n---\nWe sell tents.\n", audience },
      { title: "Brand context", text: "Second.", audience },
      {
        ...{ title: "About Acme", topics: ["Voice"], aliases: ["Acme"], activation: "always" },
        text: "\r\nTents.  \n",
      },
    ]);
    expect(note.actions.map(({ revision, at }) => [revision, at])).toEqual(
      note.revisions.map(({ id, at }) => [id, at]),
    );
    expect(await tableIn(BRAND)).toEqual([{ made: null }]);
  });

  it("needs no workspace ID where nobody wrote one, and none for a blank file", async () => {
    const repoDir = await repoWith(" \n");
    expect(await notesIn(BRAND_NONE, repoDir)).toEqual([]);
    expect(await versionIn(BRAND_NONE)).toEqual([{ version: CHANGES.length }]);
    expect(await tableIn(BRAND_NONE)).toEqual([{ made: null }]);
  });

  it("changes nothing until access.yaml says whose it is, then goes on", async () => {
    const sql = connect(BRAND_LOST);
    await updateSchema(sql, CHANGES.slice(0, retired));
    await sql.query("INSERT INTO brand_context VALUES (1, 'Private words.', NULL, now())");
    const repoDir = await repoWith("");
    const migrate = storeMigration({ databaseUrl: urlOf(BRAND_LOST), repoDir }, fail);
    expect((await migrate?.("context"))?.context?.issues).toEqual([
      { kind: "brand", code: "missing_workspace", count: 1 },
    ]);
    const { message } = await rejectionOf(Promise.resolve(migrate?.()));
    expect(message).not.toContain("Private");
    const line = /workspaceId: (\S+)$/u.exec(message);
    expect(line).not.toBeNull();
    expect(await versionIn(BRAND_LOST)).toEqual([{ version: retired }]);
    expect((await sql.query("SELECT text FROM brand_context")).rows).toEqual([
      { text: "Private words." },
    ]);
    // The line it gives is enough.
    const file = join(repoDir, "access.yaml");
    await writeFile(file, `${String(line?.[0])}\n${await readFile(file, "utf8")}`);
    await migrate?.();
    expect(await sqlNotes(sql).find(String(line?.[1]), {})).toHaveLength(1);
  });

  it("refuses another workspace's database, and a version it can't read", async () => {
    const sql = connect(BRAND_OTHER);
    await updateSchema(sql, CHANGES.slice(0, retired));
    await sql.query("INSERT INTO brand_context VALUES (1, 'Theirs.', NULL, now())");
    await sql.query("INSERT INTO note (workspace, id, version) VALUES ($1, $2, 1)", [
      randomUUID(),
      randomUUID(),
    ]);
    const repoDir = await repoWith("", WORKSPACE);
    const migrate = storeMigration({ databaseUrl: urlOf(BRAND_OTHER), repoDir }, fail);
    expect((await migrate?.("context"))?.context?.issues).toContainEqual({
      ...{ kind: "brand", code: "other_workspace", count: 1 },
    });
    expect((await rejectionOf(Promise.resolve(migrate?.()))).message).toContain(
      "another workspace",
    );
    // One note of its own shows it is this workspace's database too.
    await sql.query("INSERT INTO note (workspace, id, version) VALUES ($1, $2, 1)", [
      ...[WORKSPACE, randomUUID()],
    ]);
    await sql.query("UPDATE brand_context SET document = 'Private words.'");
    const { message } = await rejectionOf(Promise.resolve(migrate?.()));
    expect(message).toContain("Version 1");
    expect(message).not.toContain("Private");
    expect(await versionIn(BRAND_OTHER)).toEqual([{ version: retired }]);
    expect((await sql.query("SELECT count(*)::int AS n FROM note")).rows).toEqual([{ n: 2 }]);
  });
});

describe("the migrated note, as people read it after the server starts", () => {
  const OLD = "We sold kites. Ask zoe@acme.com.";
  const NOW = "We sell tents. Ask lee@acme.com.";
  const fake = fakeCube(resetCube);

  /** An older Dipper's database, updated and opened as the web server does as it starts. */
  async function started() {
    const repoDir = await noteRepo();
    const early = workspaceOf(repoDir, fake, { stores: memoryStores(fail, { testAudit: true }) });
    await done(await early.as(MAYA), "subject.initialize", {});
    const sql = connect(READERS);
    await updateSchema(sql, CHANGES.slice(0, retired));
    await sql.query(
      `INSERT INTO brand_context (version, text, person, at) VALUES
        (1, $1, 'gone@acme.com', '2026-01-01'), (2, $2, 'gone@acme.com', '2026-02-01')`,
      [OLD, NOW],
    );
    const options = { makeTables: true, repoDir };
    const stores = await postgresStores(urlOf(READERS), fail, options);
    onTestFinished(stores.close);
    const [row] = (await sql.query("SELECT workspace, id FROM note")).rows;
    const { workspace, id } = Value.Parse(
      Type.Object({ workspace: Type.String(), id: Type.String() }),
      row,
    );
    const kept = async () => only(await sqlNotes(sql).find(workspace, { ids: [id] }));
    const [first, second] = (await kept()).revisions;
    if (first === undefined || second === undefined) {
      throw new Error("The note has no two versions.");
    }
    return { space: workspaceOf(repoDir, fake, { stores }), sql, id, kept, first, second };
  }

  async function done(context: Context, name: string, input: object): Promise<string> {
    const reply = await runCommand(name, input, context);
    expect(reply).toMatchObject({ ok: true });
    return JSON.stringify(reply);
  }

  /** No table still holds what any version said. */
  async function expectNoWords(sql: ReturnType<typeof connect>) {
    const tables = await sql.query(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
        WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
    );
    for (const { name } of Value.Parse(Names, tables.rows)) {
      const found = await sql.query(
        `SELECT count(*)::int AS n FROM ${name} AS t WHERE t::text ~ 'kites|tents|canoes'`,
      );
      expect({ name, rows: found.rows }).toEqual({ name, rows: [{ n: 0 }] });
    }
  }

  it("opens only the newest to people who aren't admins, and clears every version at once", async () => {
    const { space, sql, id, kept, first, second } = await started();
    const [ana, nia] = [await space.as(ANA), await space.as(NIA)];
    // Every conversation starts with the newest, its contacts masked for whoever may not see them.
    const prompt = await alwaysContextForModel(ana);
    expect(prompt).toContain("We sell tents.");
    expect(prompt).not.toMatch(/lee@|kites/u);
    expect(await alwaysContextForModel(nia)).not.toContain("kites");

    const document = `note:${id}`;
    expect(await view(ana, "note.get", { id })).toMatchObject({ revision: second.id });
    for (const input of [
      { id, revision: first.id },
      { id, knownAt: "2026-01-15T00:00:00Z" },
    ]) {
      expect(await runCommand("note.get", input, ana)).toMatchObject(MISSING);
      const read = await runCommand("context.get", { ...input, id: document }, ana);
      expect(read).toMatchObject(MISSING);
      // An admin reads the older one, and a model reading it for them gets no contacts.
      const old = await view(nia, "note.get", input);
      expect(old).toMatchObject({ revision: first.id });
      expect(old.text).toBe(OLD);
      const shown = await view(await space.as(NIA, { surface: CHAT }), "note.get", input);
      expect(shown.text).toBe("We sold kites. Ask [email].");
    }
    const lists: [string, object][] = [
      ["note.history", { id }],
      ["note.list", {}],
      ["note.list", { knownAt: "2026-01-15T00:00:00Z" }],
      ["context.history", { id: document }],
      ["context.search", { contains: "kites" }],
      ["context.search", { grep: ["-i", "kites"] }],
      ["context.search", { knownAt: "2026-01-15T00:00:00Z" }],
    ];
    for (const [name, input] of lists) {
      const seen = await done(ana, name, input);
      expect(seen).not.toContain("kites");
      expect(seen).not.toContain(first.id);
    }
    // Changes are for developers, who are no admins by that.
    const changes = await done(await space.as(OMAR), "context.changes", {});
    expect(changes).toContain("tents");
    expect(changes).not.toContain("kites");
    expect(await done(nia, "note.history", { id })).toContain("kites");

    // Nobody here wrote it, so an admin changes it, as themselves.
    const next = { id, revision: second.id, title: "About us", text: "We sell canoes." };
    expect(await runCommand("note.revise", next, ana)).toMatchObject({ ok: false });
    const draft = await view(nia, "note.revise", next);
    expect(await alwaysContextForModel(ana)).toBe(String(prompt));
    await view(nia, "note.publish", { id, revision: draft.revision });
    const after = await kept();
    expect(after.revisions.map(({ email, base }) => [email, base])).toEqual([
      ["gone@acme.com", null],
      ["gone@acme.com", first.id],
      [NIA, second.id],
    ]);
    expect(after.revisions[2]?.person).not.toBe(second.person);
    expect(after.actions.at(-1)).toMatchObject({ email: NIA, revision: draft.revision });
    expect(await alwaysContextForModel(ana)).toContain("We sell canoes.");
    expect(await alwaysContextForModel(ana)).not.toContain("tents");
    expect(await done(ana, "note.history", { id })).not.toContain("kites");

    await done(nia, "note.erase", { id, confirm: true });
    const { rows } = await sql.query("SELECT body FROM note_revision");
    expect(rows).toEqual([1, 2, 3].map(() => ({ body: { text: "" } })));
    expect(await alwaysContextForModel(ana)).toBeUndefined();
    expect(await done(nia, "note.history", { id })).not.toMatch(/kites|tents|canoes/u);
    await expectNoWords(sql);
  });
});
