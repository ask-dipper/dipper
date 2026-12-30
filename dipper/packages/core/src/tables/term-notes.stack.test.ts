// Each term's move into an ordinary note, on this run's Postgres (moveTermsToNotes).
import { describe, expect, it, onTestFinished } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { sqlNotes } from "../notes/sql.ts";
import type { NoteRecord } from "../notes/store.ts";
import { alwaysContextForModel, runCommand } from "../registry.ts";
import { newSubjectId } from "../repo/subject.ts";
import { memoryStores, postgresStores, storeMigration } from "../stores.ts";
import { clientRepo, commitAll } from "../test/client-repo.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { resetCube } from "../test/metric-repo.ts";
import { ANA, MAYA, noteRepo, SAM, workspaceOf } from "../test/note-cases.ts";
import type { LegacyTerm } from "../terms/history.ts";
import { CHANGES } from "./changes.ts";
import { TERM_NOTES } from "./term-notes.ts";
import { updateSchema } from "./update.ts";

const KEEPS = "term_note_keeps";
const LOST = "term_note_lost";
const OTHER = "term_note_other";
const NEW = "term_note_new";
const NONE = "term_note_none";
const PART = "term_note_part";
const READERS = "term_note_readers";
const { connect, urlOf } = testDatabases(KEEPS, LOST, OTHER, NEW, NONE, PART, READERS);
const before = CHANGES.indexOf(TERM_NOTES);
const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const MAYA_ID = "22222222-2222-4222-8222-222222222222";
const finance = { groups: ["finance"] };

const versionIn = async (database: string) =>
  (await connect(database).query("SELECT version FROM schema_version")).rows;
const countIn = async (database: string) =>
  (await connect(database).query("SELECT count(*)::int AS n FROM note")).rows;

const printed = (header: string, text: string) => `---\ntype: term\n${header}\n---\n\n${text}\n`;

async function writeTerm(repoDir: string, id: string, text: string) {
  await mkdir(join(repoDir, "terms"), { recursive: true });
  await writeFile(join(repoDir, "terms", `${id}.md`), text);
}

/** A client repo with one term. Its access.yaml names the workspace, or doesn't yet. */
async function repoWith(text: string, workspace?: string, history = true): Promise<string> {
  const repoDir = await clientRepo(history);
  const file = join(repoDir, "access.yaml");
  const access = (await readFile(file, "utf8")).replace(/^workspaceId:.*\n/mu, "");
  await writeFile(file, workspace === undefined ? access : `workspaceId: ${workspace}\n${access}`);
  await writeTerm(repoDir, "stockist", text);
  if (history) {
    await commitAll(repoDir, "Add a term");
  }
  return repoDir;
}

const STOCKIST = printed("title: Stockist", "A shop that sells our tents.");

function withVersions(notes: readonly NoteRecord[], count: number): NoteRecord {
  const note = notes.find(({ version }) => version === count);
  if (note === undefined) {
    throw new Error(`No note has ${String(count)} versions.`);
  }
  return note;
}

describe("the glossary", () => {
  it("becomes a note for each term, with every version, its words, author, time and readers", async () => {
    const sql = connect(KEEPS);
    await updateSchema(sql, CHANGES.slice(0, before));
    const long = `${"Long. ".repeat(6000)}End`;
    const terms: LegacyTerm[] = [
      {
        id: "stockist",
        versions: [
          {
            term: { id: "stockist", title: "Shop", description: "One.", audience: finance },
            at: "2026-01-01T00:00:00.000Z",
            author: "Maya@acme.com",
          },
          {
            term: {
              id: "stockist",
              title: "Stockist",
              topics: ["Sales"],
              aliases: ["Retailer"],
              activation: "always",
              alwaysFor: finance,
              description: "Two.\n\n- a list",
            },
            at: "2026-02-01T00:00:00.000Z",
            author: "gone@acme.com",
          },
          // What the file says now, which no commit holds.
          { term: { id: "stockist", title: "Stockist", description: "Three." } },
        ],
      },
      {
        id: "wholesale",
        versions: [
          {
            term: { id: "wholesale", title: "Wholesale", description: long },
            at: "2026-03-01T00:00:00.000Z",
            author: "gone@acme.com",
          },
        ],
      },
    ];
    await updateSchema(sql, CHANGES, {
      terms: async () => Promise.resolve(terms),
      noteHome: async () =>
        Promise.resolve({
          workspace: WORKSPACE,
          personOf: (email) => (email.toLowerCase() === MAYA ? MAYA_ID : undefined),
        }),
    });
    const notes = await sqlNotes(sql).find(WORKSPACE, {});
    expect(notes).toHaveLength(2);
    const stockist = withVersions(notes, 3);
    const wholesale = withVersions(notes, 1);
    const [first, second, third] = [0, 1, 2].map((at) => ({ ...stockist.revisions[at] }));
    expect(stockist).toMatchObject({
      subjects: [{ kind: "workspace", id: WORKSPACE }],
      revisions: [
        { email: "Maya@acme.com", person: MAYA_ID, at: "2026-01-01T00:00:00.000Z", base: null },
        { email: "gone@acme.com", at: "2026-02-01T00:00:00.000Z", base: first?.id },
        { email: "unknown", base: second?.id },
      ],
    });
    expect(stockist.revisions.map(({ body }) => body)).toEqual([
      { title: "Shop", audience: finance, text: "One." },
      {
        ...{ title: "Stockist", topics: ["Sales"], aliases: ["Retailer"] },
        ...{ activation: "always", alwaysFor: finance, text: "Two.\n\n- a list" },
      },
      { title: "Stockist", text: "Three." },
    ]);
    expect(stockist.actions.map(({ what, revision }) => [what, revision])).toEqual(
      stockist.revisions.map(({ id }) => ["published", id]),
    );
    // A definition longer than a note may be when it is next changed stays whole.
    expect(wholesale.revisions[0]?.body.text).toBe(long);
    expect(wholesale.revisions[0]?.person).toBe(String(second?.person));
    expect(third?.person).not.toBe(second?.person);
    // Nothing outside the words says what a term was called, so erasing a note leaves no name.
    const { rows } = await sql.query("SELECT operation FROM note_action");
    expect(JSON.stringify(rows)).not.toMatch(/stockist|wholesale/u);
  });

  it("moves once, and a file changed later stays a file", async () => {
    const repoDir = await repoWith(STOCKIST, WORKSPACE);
    const migrate = storeMigration({ databaseUrl: urlOf(NEW), repoDir }, fail);
    // A database with no tables yet is told of the terms too.
    expect(await migrate?.("context")).toEqual({
      ...{ from: 0, to: 0, context: { checked: 1, issues: [] } },
    });
    await migrate?.();
    const text = await readFile(join(repoDir, "terms", "stockist.md"), "utf8");
    expect(text).toBe(STOCKIST);
    await writeTerm(repoDir, "later", printed("title: Later", "Private words."));
    await writeTerm(repoDir, "broken", "Not a term.");
    await migrate?.();
    expect(await countIn(NEW)).toEqual([{ n: 1 }]);
    // The files are only copies now, so the check says nothing of them.
    expect((await migrate?.("context"))?.context).toEqual({ checked: 1, issues: [] });
  });

  it("changes nothing until access.yaml says whose they are, then goes on without Git", async () => {
    await updateSchema(connect(LOST), CHANGES.slice(0, before));
    const repoDir = await repoWith(STOCKIST, undefined, false);
    const migrate = storeMigration({ databaseUrl: urlOf(LOST), repoDir }, fail);
    expect((await migrate?.("context"))?.context).toEqual({
      checked: 1,
      issues: [{ kind: "term", code: "missing_workspace", count: 1 }],
    });
    const { message } = await rejectionOf(Promise.resolve(migrate?.()));
    expect(message).not.toMatch(/stockist|tents/iu);
    const line = /workspaceId: (\S+)$/u.exec(message);
    expect(await versionIn(LOST)).toEqual([{ version: before }]);
    expect(await countIn(LOST)).toEqual([{ n: 0 }]);
    // The line it gives is enough.
    const file = join(repoDir, "access.yaml");
    await writeFile(file, `${String(line?.[0])}\n${await readFile(file, "utf8")}`);
    await migrate?.();
    const [note] = await sqlNotes(connect(LOST)).find(String(line?.[1]), {});
    expect(note?.revisions).toMatchObject([
      { email: "unknown", body: { title: "Stockist", text: "A shop that sells our tents." } },
    ]);
  });

  it("refuses another workspace's database, and a term it can't read", async () => {
    const sql = connect(OTHER);
    await updateSchema(sql, CHANGES.slice(0, before));
    const add = async (workspace: string) =>
      sql.query("INSERT INTO note (workspace, id, version) VALUES ($1, $2, 1)", [
        ...[workspace, newSubjectId()],
      ]);
    await add(newSubjectId());
    const repoDir = await repoWith(printed("title: Stockist", "Long. ".repeat(6000)), WORKSPACE);
    const migrate = storeMigration({ databaseUrl: urlOf(OTHER), repoDir }, fail);
    const termIssues = async () =>
      (await migrate?.("context"))?.context?.issues.filter(({ kind }) => kind === "term");
    expect(await termIssues()).toEqual([
      { kind: "term", code: "other_workspace", count: 1 },
      { kind: "term", code: "too_long", count: 1 },
    ]);
    const other = await rejectionOf(Promise.resolve(migrate?.()));
    expect(other.message).toContain("another workspace");
    // One note of its own shows it is this workspace's database too.
    await add(WORKSPACE);
    const broken = "title: Private title\nprivate_field: 1\naudience: { groups: [private_group] }";
    await writeTerm(repoDir, "secret_deal", printed(broken, "Private words."));
    await commitAll(repoDir, "Break a term");
    expect(await termIssues()).toEqual([{ kind: "term", code: "unreadable_terms", count: 1 }]);
    // Only the check, which runs on the stack's own machine, says which file to mend.
    const checked = (await migrate?.("context"))?.context?.termProblem;
    expect(checked).toContain("terms/secret_deal.md");
    expect(checked).not.toMatch(/private/iu);
    const { message } = await rejectionOf(Promise.resolve(migrate?.()));
    expect(message).toContain("checkContext");
    expect(message).not.toMatch(/secret_deal|private/iu);
    // Git trouble isn't blamed on a file.
    const git = updateSchema(sql, CHANGES, {
      terms: async () => Promise.reject(new CommandError("upstream", "secret_deal")),
    });
    const { message: unread } = await rejectionOf(git);
    expect(unread).toContain("Git history");
    expect(unread).not.toContain("secret_deal");
    expect(await versionIn(OTHER)).toEqual([{ version: before }]);
    expect(await countIn(OTHER)).toEqual([{ n: 2 }]);
  });

  it("goes on without an old version nobody can mend, and says so before", async () => {
    await updateSchema(connect(PART), CHANGES.slice(0, before));
    const repoDir = await repoWith("Not a term.", WORKSPACE);
    await writeTerm(repoDir, "stockist", STOCKIST);
    await commitAll(repoDir, "Mend the term");
    const migrate = storeMigration({ databaseUrl: urlOf(PART), repoDir }, fail);
    expect((await migrate?.("context"))?.context).toEqual({
      checked: 1,
      issues: [{ kind: "term", code: "incomplete_history", count: 1 }],
    });
    await migrate?.();
    const [note] = await sqlNotes(connect(PART)).find(WORKSPACE, {});
    expect(note?.revisions).toHaveLength(1);
  });

  it("needs no workspace ID where there are no terms", async () => {
    const repoDir = await repoWith(STOCKIST);
    await rm(join(repoDir, "terms"), { recursive: true });
    await commitAll(repoDir, "Remove the terms");
    const migrate = storeMigration({ databaseUrl: urlOf(NONE), repoDir }, fail);
    expect(await migrate?.()).toEqual({ from: 0, to: CHANGES.length });
    // A term someone removed doesn't come back.
    expect(await countIn(NONE)).toEqual([{ n: 0 }]);
  });
});

describe("the notes the terms became, as people read them", () => {
  const fake = fakeCube(resetCube);

  async function done(context: Context, name: string, input: object): Promise<string> {
    const reply = await runCommand(name, input, context);
    expect(reply).toMatchObject({ ok: true });
    return JSON.stringify(reply);
  }

  it("keeps a restricted term, and a version that was restricted, from everyone else", async () => {
    const repoDir = await noteRepo();
    const early = workspaceOf(repoDir, fake, { stores: memoryStores(fail, { testAudit: true }) });
    await done(await early.as(MAYA), "subject.initialize", {});
    const closed = "audience: { groups: [finance] }";
    // One was open and is closed now, and the other the other way round.
    await writeTerm(repoDir, "margin", printed("title: Margin", "Kites earn most."));
    await writeTerm(repoDir, "stockist", printed(`title: Shop\n${closed}`, "Yurts, secretly."));
    await commitAll(repoDir, "Add terms");
    await writeTerm(repoDir, "margin", printed(`title: Margin\n${closed}`, "Canoes earn most."));
    await writeTerm(
      repoDir,
      "stockist",
      printed("title: Stockist\nactivation: always", "A shop that sells tents."),
    );
    await commitAll(repoDir, "Change who reads the terms");
    const options = { makeTables: true, repoDir };
    const stores = await postgresStores(urlOf(READERS), fail, options);
    onTestFinished(stores.close);
    const space = workspaceOf(repoDir, fake, { stores });
    const [ana, sam] = [await space.as(ANA), await space.as(SAM)];

    const access = await readFile(join(repoDir, "access.yaml"), "utf8");
    const workspace = String(/^workspaceId: (\S+)/mu.exec(access)?.[1]);
    const notes = await sqlNotes(connect(READERS)).find(workspace, {});
    expect(notes).toHaveLength(2);
    const hidden = /kites|canoes|yurts|margin/iu;
    expect(await alwaysContextForModel(ana)).toContain("A shop that sells tents.");
    expect(await alwaysContextForModel(ana)).not.toMatch(hidden);
    expect(await done(ana, "note.list", {})).not.toMatch(hidden);
    for (const contains of ["kites", "canoes", "yurts"]) {
      expect(await runCommand("context.search", { contains }, ana)).toMatchObject({
        ok: true,
        result: { items: [] },
      });
    }
    for (const { id } of notes) {
      const reply = JSON.stringify(await runCommand("note.history", { id }, ana));
      expect(reply).not.toMatch(hidden);
    }
    const seen = await Promise.all(notes.map(async ({ id }) => done(sam, "note.history", { id })));
    for (const word of ["Kites", "Canoes", "Yurts", "tents"]) {
      expect(seen.join("\n")).toContain(word);
    }
  });
});
