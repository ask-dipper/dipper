// Notes in the real Postgres, opened as the web server and the CLI open it.
import { expect, it, onTestFinished } from "bun:test";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { OpenStores } from "../store-types.ts";
import { postgresStores, storeMigration } from "../stores.ts";
import { CHANGES } from "../tables/changes.ts";
import { runCommand } from "../registry.ts";
import { updateSchema } from "../tables/update.ts";
import { knownBy, liveRevision } from "../notes/history.ts";
import { NoteView } from "../notes/schema.ts";
import { NOTE_OPERATIONS, NOTE_TABLES, sqlNotes } from "../notes/sql.ts";
import { newSubjectId } from "../repo/subject.ts";
import { CONTEXT_CASES } from "../test/context-cases.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { resetCube } from "../test/metric-repo.ts";
import { noteCases, noteRepo, SAM, workspaceOf } from "../test/note-cases.ts";
import { DELIVERY_CASES } from "../test/note-delivery-cases.ts";
import { TITLE_CASES } from "../test/note-title-cases.ts";

const CASES = "note_cases";
const OLDER = "note_older";
const KEEPS = "note_keeps";
const UNNAMED = "note_unnamed";
const TIMES = "note_times";
const MATCHES = "note_matches";
const EVIDENCE = "note_evidence";
const CORRECTIONS = "note_corrections";
const REPLACES = "note_replaces";
const LOCKS = "note_locks";
const DOCUMENTS = "note_documents";
const databases = testDatabases(
  DOCUMENTS,
  REPLACES,
  LOCKS,
  CORRECTIONS,
  EVIDENCE,
  CASES,
  OLDER,
  KEEPS,
  UNNAMED,
  TIMES,
  MATCHES,
);
const fake = fakeCube(resetCube);

/** Each case has its own notes, but shares the database's single-workspace tables. */
async function open(): Promise<OpenStores> {
  const stores = await postgresStores(databases.urlOf(CASES), fail, { makeTables: true });
  onTestFinished(stores.close);
  await databases
    .connect(CASES)
    .query("TRUNCATE action_log, business_event, business_event_revision");
  return stores;
}

noteCases(fake, open);
noteCases(fake, open, CONTEXT_CASES);
noteCases(fake, open, TITLE_CASES);
noteCases(fake, open, DELIVERY_CASES);

/** The schema stage 1 of the kernel shipped with. */
const STAGE_ONE = CHANGES.indexOf(NOTE_TABLES);
const BEFORE_OPERATIONS = CHANGES.indexOf(NOTE_OPERATIONS);

it("adds its tables to a database stage 1 made, keeping what it holds", async () => {
  const sql = databases.connect(OLDER);
  expect(STAGE_ONE).toBeGreaterThan(0);
  expect(BEFORE_OPERATIONS).toBeGreaterThan(STAGE_ONE);
  await updateSchema(sql, CHANGES.slice(0, STAGE_ONE));
  const kept = ["op", "app.publish", "sam@acme.com", "cli", "2026-11-18T14:00:00.000Z"];
  await sql.query(
    "INSERT INTO audit_action (operation,command,person,surface,at) VALUES ($1,$2,$3,$4,$5)",
    kept,
  );
  const databaseUrl = databases.urlOf(OLDER);
  expect((await rejectionOf(postgresStores(databaseUrl, fail))).message).toContain("stack.migrate");
  const migrate = storeMigration({ databaseUrl }, fail);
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
  const by = { person: newSubjectId(), email: "sam@acme.com" };
  const revision = (text: string) => ({
    id: newSubjectId(),
    ...by,
    base: null,
    body: { title: "A note", text },
  });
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

it("replaces a note once, whole or not at all, and never changes that record", async () => {
  await updateSchema(databases.connect(REPLACES));
  const [one, two] = [databases.connect(REPLACES), databases.connect(REPLACES)];
  const store = sqlNotes(one);
  const workspace = newSubjectId();
  const by = { person: newSubjectId(), email: "sam@acme.com" };
  const written = async () => {
    const note = { id: newSubjectId(), subjects: [{ kind: "workspace" as const, id: workspace }] };
    const revision = {
      id: newSubjectId(),
      ...by,
      base: null,
      body: { title: "Words", text: "Words." },
    };
    expect(await store.save(workspace, { note: { ...note, version: 0 }, revision })).toBe(true);
    return { id: note.id, revision: revision.id, version: 1 };
  };
  const [a, b] = [await written(), await written()];
  const crossed = await Promise.all([
    store.supersede(workspace, { original: a, replacement: b, ...by, operation: "ab" }),
    sqlNotes(two).supersede(workspace, { original: b, replacement: a, ...by, operation: "ba" }),
  ]);
  expect(crossed.filter((saved) => saved)).toHaveLength(1);
  const kept = await store.find(workspace, {});
  expect(kept.map(({ version }) => version)).toEqual([2, 2]);
  expect(kept.filter(({ superseded }) => superseded !== undefined)).toHaveLength(1);
  // The first note's counter goes back when the second changed.
  const [fresh, stale] = [await written(), { ...a, version: 1 }];
  for (const [original, replacement] of [
    [fresh, stale],
    [stale, fresh],
  ] as const) {
    const save = { original, replacement, ...by, operation: newSubjectId() };
    expect(await store.supersede(workspace, save)).toBe(false);
  }
  expect(await store.find(workspace, { ids: [fresh.id] })).toMatchObject([{ version: 1 }]);
  for (const change of [
    "UPDATE note_supersession SET email = 'li@acme.com'",
    "DELETE FROM note_supersession",
  ]) {
    expect((await rejectionOf(one.query(change))).message).toContain("never changed");
  }
  const withdrawing = await written();
  expect(await store.withdraw(workspace, { note: withdrawing, ...by, operation: null })).toBe(true);
  expect(await store.withdraw(workspace, { note: withdrawing, ...by, operation: null })).toBe(
    false,
  );
  for (const change of [
    "UPDATE note_withdrawal SET email = 'li@acme.com'",
    "DELETE FROM note_withdrawal",
  ]) {
    expect((await rejectionOf(one.query(change))).message).toContain("never changed");
  }
  const erasing = await written();
  // Direct SQL redaction without an erasure row is still refused by note_keeps.
  expect(
    (
      await rejectionOf(
        one.query(
          `UPDATE note_revision SET body = '{"text":""}'::jsonb, evidence = NULL WHERE note = $1`,
          [erasing.id],
        ),
      )
    ).message,
  ).toContain("never changed");
  await store.erase(workspace, { id: erasing.id, ...by, operation: newSubjectId() });
  const after = await store.find(workspace, { ids: [erasing.id] });
  expect(after[0]?.revisions[0]?.body).toEqual({ text: "" });
  expect(after[0]?.erased).toBeDefined();
  for (const change of [
    "UPDATE note_erasure SET email = 'li@acme.com'",
    "DELETE FROM note_erasure",
    `DELETE FROM note_revision WHERE note = '${erasing.id}'`,
  ]) {
    expect((await rejectionOf(one.query(change))).message).toContain("never changed");
  }
});

it("waits its turn when a correction is published again as it replaces its original", async () => {
  await updateSchema(databases.connect(LOCKS));
  const [holder, one, two] = [
    databases.connect(LOCKS),
    databases.connect(LOCKS),
    databases.connect(LOCKS),
  ];
  const store = sqlNotes(one);
  const workspace = newSubjectId();
  const by = { person: newSubjectId(), email: "sam@acme.com" };
  const subjects = [{ kind: "workspace" as const, id: workspace }];
  // The correction sorts first, so locking the original first would cross the other write.
  const [first = "", last = ""] = [newSubjectId(), newSubjectId()].toSorted();
  const words = () => ({
    id: newSubjectId(),
    ...by,
    base: null,
    body: { title: "Words", text: "Words." },
  });
  const live = (revision: string) => ({
    what: "published" as const,
    ...by,
    revision,
    operation: newSubjectId(),
  });
  const old = words();
  const original = { id: last, subjects, version: 0 };
  expect(await store.save(workspace, { note: original, revision: old, action: live(old.id) })).toBe(
    true,
  );
  const fix = words();
  const corrects = { id: last, revision: old.id };
  const correction = { id: first, subjects, corrects, version: 0 };
  expect(
    await store.save(workspace, { note: correction, revision: fix, action: live(fix.id) }),
  ).toBe(true);
  const waiting = async (count: number) => {
    const query = `SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    while ((await holder.query(query)).rows.length < count) {
      await Bun.sleep(10);
    }
  };
  const again = words();
  const writes = await holder.transaction(async (tx) => {
    await tx.query("SELECT 1 FROM note WHERE id = $1 FOR UPDATE", [last]);
    const published = store.save(workspace, {
      note: { ...correction, version: 1 },
      revision: again,
      action: live(again.id),
      originalLive: old.id,
    });
    await waiting(1);
    const replaced = sqlNotes(two).supersede(workspace, {
      original: { id: last, revision: old.id, version: 1 },
      replacement: { id: first, revision: fix.id, version: 1 },
      ...by,
      operation: newSubjectId(),
    });
    await waiting(2);
    return { settled: Promise.all([published, replaced]) };
  });
  expect(await writes.settled).toEqual([true, false]);
});

const AUTHOR = { email: "sam@acme.com" };

async function seed(database: string, at: string, version: number, changes = CHANGES) {
  const sql = databases.connect(database);
  await updateSchema(sql, changes);
  const workspace = newSubjectId();
  const by = { person: newSubjectId(), ...AUTHOR };
  const subjects = [{ kind: "workspace" as const, id: workspace }];
  const note = { id: newSubjectId(), subjects, version };
  const revision = { id: newSubjectId(), ...by, base: null, body: { text: "One." } };
  await sql.query("INSERT INTO note VALUES ($1, $2, $3)", [workspace, note.id, version]);
  await sql.query(
    "INSERT INTO note_subject (workspace, note, kind, id, place) VALUES ($1, $2, 'workspace', $1, 0)",
    [workspace, note.id],
  );
  await sql.query(
    `INSERT INTO note_revision (workspace, note, id, person, email, at, body)
      VALUES ($1, $2, $3, $4, $5, $6, '{"text":"One."}')`,
    [workspace, note.id, revision.id, by.person, by.email, at],
  );
  return { sql, workspace, by, note, revision };
}

it("upgrades a published note and its audit row without backfilling evidence", async () => {
  const at = "2026-11-18T14:00:00.000Z";
  const before = CHANGES.findIndex((step) =>
    step.some(
      (change) =>
        typeof change === "string" && change.includes("ADD COLUMN IF NOT EXISTS evidence"),
    ),
  );
  expect(before).toBeGreaterThan(BEFORE_OPERATIONS);
  const { sql, workspace, by, note, revision } = await seed(
    EVIDENCE,
    at,
    2,
    CHANGES.slice(0, before),
  );
  await sql.query(
    `INSERT INTO audit_action (operation,command,person,surface,at) VALUES ('op','note.publish',$1,'cli',$2)`,
    [by.email, at],
  );
  await sql.query(
    `INSERT INTO note_action (workspace,note,what,person,email,at,revision,operation)
    VALUES ($1,$2,'published',$3,$4,$5,$6,'op')`,
    [workspace, note.id, by.person, by.email, at, revision.id],
  );
  await updateSchema(sql);
  const store = sqlNotes(sql);
  expect(await store.find(workspace, {})).toEqual([
    {
      ...note,
      revisions: [{ ...revision, at }],
      actions: [{ what: "published", ...by, at, revision: revision.id, operation: "op" }],
    },
  ]);
  expect((await sql.query("SELECT run, task FROM action_log")).rows).toEqual([
    { run: "op", task: "command:note.publish" },
  ]);
  expect(
    (await rejectionOf(sql.query("UPDATE note_revision SET evidence = '[]'"))).message,
  ).toContain("never changed");
  const link = { kind: "note", id: note.id, revision: revision.id, relation: "supports" };
  const tooMany = JSON.stringify(Array.from({ length: 21 }, () => link));
  const overflow = sql.query(
    `INSERT INTO note_revision (workspace,note,id,person,email,at,body,evidence)
    VALUES ($1,$2,$3,$4,$5,$6,'{"text":"Too many."}',$7::jsonb)`,
    [workspace, note.id, newSubjectId(), by.person, by.email, at, tooMany],
  );
  expect(await rejectionOf(overflow)).toMatchObject({ code: "23514" });
  await sql.query(
    `INSERT INTO note_revision (workspace,note,id,person,email,at,body,evidence)
    VALUES ($1,$2,$3,$4,$5,$6,'{"text":"Next."}',$7::jsonb)`,
    [
      workspace,
      note.id,
      newSubjectId(),
      by.person,
      by.email,
      at,
      JSON.stringify([null, { ...link, kind: "unknown" }, link, { ...link, title: "Unexpected" }]),
    ],
  );
  const [found] = await store.find(workspace, {});
  expect(found?.revisions[1]).toMatchObject({ body: { text: "Next." }, evidence: [link] });
});

it("keeps legacy publications but refuses new ones without an audit operation", async () => {
  const at = "2026-11-18T14:00:00.000Z";
  const { sql, workspace, by, note, revision } = await seed(
    UNNAMED,
    at,
    2,
    CHANGES.slice(0, BEFORE_OPERATIONS),
  );
  const legacyPublish = async (id: string) =>
    sql.query(
      `INSERT INTO note_action (workspace, note, what, person, email, at, revision)
        VALUES ($1, $2, 'published', $3, $4, $5, $6)`,
      [workspace, note.id, by.person, by.email, at, id],
    );
  await legacyPublish(revision.id);
  await updateSchema(sql);
  const store = sqlNotes(sql);
  const [found] = await store.find(workspace, { ids: [note.id] });
  expect(found).toMatchObject({
    subjects: note.subjects,
    revisions: [{ id: revision.id, body: revision.body }],
    actions: [{ revision: revision.id, at, operation: null }],
  });
  const next = {
    ...revision,
    id: newSubjectId(),
    base: revision.id,
    body: { title: "Two", text: "Two." },
  };
  expect(await store.save(workspace, { note, revision: next })).toBe(true);
  expect(await rejectionOf(legacyPublish(next.id))).toMatchObject({
    code: "23514",
    constraint: "note_action_requires_operation",
  });
  const action = { what: "published" as const, ...by, revision: next.id, operation: "op" };
  expect(await store.save(workspace, { note: { ...note, version: 3 }, action })).toBe(true);
  expect(await store.find(workspace, { ids: [note.id] })).toMatchObject([
    {
      actions: [
        { revision: revision.id, operation: null },
        { revision: next.id, operation: "op" },
      ],
    },
  ]);
});

it("keeps the first publication at its knownAt boundary when Postgres is behind", async () => {
  // As a host or database whose clock ran ahead would have left it.
  const { sql, workspace, by, note, revision } = await seed(TIMES, "2100-01-01T00:00:00.000Z", 1);
  const store = sqlNotes(sql);
  const action = { what: "published" as const, ...by, revision: revision.id, operation: "op" };
  expect(await store.save(workspace, { note, action })).toBe(true);
  const next = {
    ...revision,
    id: newSubjectId(),
    base: revision.id,
    body: { title: "Two", text: "Two." },
  };
  expect(await store.save(workspace, { note: { ...note, version: 2 }, revision: next })).toBe(true);
  const second = { ...action, revision: next.id, operation: "next" };
  expect(await store.save(workspace, { note: { ...note, version: 3 }, action: second })).toBe(true);
  const [found] = await store.find(workspace, { ids: [note.id] });
  if (!found) {
    throw new Error("Missing note");
  }
  const first = "2100-01-01T00:00:00.001Z";
  expect(found.actions).toMatchObject([{ at: first }, { at: "2100-01-01T00:00:00.003Z" }]);
  expect(found.revisions[1]?.at).toBe("2100-01-01T00:00:00.002Z");
  expect(liveRevision(knownBy(found, first))).toBe(revision.id);
  expect(liveRevision(found)).toBe(next.id);
});

it("matches each publication to one audit row, even when the reply is lost", async () => {
  const stores = await postgresStores(databases.urlOf(MATCHES), fail, { makeTables: true });
  onTestFinished(stores.close);
  const sql = databases.connect(MATCHES);
  /** `before` fails inside the transaction, so it rolls back. `after` loses the reply. */
  let lose: "before" | "after" | undefined;
  const notes = sqlNotes({
    query: sql.query,
    transaction: async (work) => {
      const result = await sql.transaction(async (tx) => {
        const done = await work(tx);
        if (lose === "before") {
          throw new Error("lost before COMMIT");
        }
        return done;
      });
      if (lose === "after") {
        throw new Error("lost after COMMIT");
      }
      return result;
    },
  });
  const workspace = workspaceOf(await noteRepo(), fake, { stores: { ...stores, notes } });
  const maya = await workspace.as("maya@acme.com");
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  const sam = await workspace.as(SAM);
  const draft = async (text: string) => {
    const reply = await runCommand("note.create", { title: "A note", text }, sam);
    return Value.Parse(NoteView, reply.ok ? reply.result : reply);
  };
  const publish = async ({ id, revision }: NoteView) =>
    runCommand("note.publish", { id, revision }, sam);
  const actionsOf = async ({ id }: NoteView) =>
    (
      await sql.query(
        `SELECT a.what AS outcome FROM note_action n JOIN action_log a ON a.run = n.operation
          WHERE n.note = $1 AND a.task = 'command:note.publish' AND a.what <> 'began'`,
        [id],
      )
    ).rows;
  const [first, second, committed, rolledBack] = [
    await draft("First."),
    await draft("Second."),
    await draft("Committed."),
    await draft("Rolled back."),
  ];
  await Promise.all([publish(first), publish(second)]);
  expect(await actionsOf(first)).toEqual([{ outcome: "done" }]);
  expect(await actionsOf(second)).toEqual([{ outcome: "done" }]);
  lose = "after";
  await rejectionOf(publish(committed));
  expect(await actionsOf(committed)).toEqual([{ outcome: "unknown" }]);
  lose = "before";
  await rejectionOf(publish(rolledBack));
  expect(await actionsOf(rolledBack)).toEqual([]);
});

it("upgrades evidence and audit history in place and prevents retargeting corrections", async () => {
  const before = CHANGES.findIndex((step) =>
    step.some(
      (change) =>
        typeof change === "string" && change.includes("ADD COLUMN IF NOT EXISTS corrects_id"),
    ),
  );
  expect(before).toBeGreaterThan(BEFORE_OPERATIONS);
  const at = "2026-11-18T14:00:00.000Z";
  const { sql, workspace, note, by, revision } = await seed(
    CORRECTIONS,
    at,
    3,
    CHANGES.slice(0, before),
  );
  const evidence = [{ kind: "workspace", id: workspace, relation: "supports" } as const];
  const cited = newSubjectId();
  await sql.query(
    `INSERT INTO note_revision (workspace,note,id,person,email,at,body,evidence)
 VALUES ($1,$2,$3,$4,$5,$6,'{"text":"Cited"}',$7)`,
    [workspace, note.id, cited, by.person, by.email, at, JSON.stringify(evidence)],
  );
  await sql.query(
    `INSERT INTO audit_action (operation,command,person,surface,at) VALUES ('op','note.publish',$1,'cli',$2)`,
    [by.email, at],
  );
  await sql.query(
    `INSERT INTO note_action (workspace,note,what,person,email,at,revision,operation)
 VALUES ($1,$2,'published',$3,$4,$5,$6,'op')`,
    [workspace, note.id, by.person, by.email, at, cited],
  );
  await updateSchema(sql);
  const store = sqlNotes(sql);
  const [found] = await store.find(workspace, {});
  expect(found).toEqual({
    ...note,
    revisions: [
      { ...revision, at },
      { ...revision, id: cited, body: { text: "Cited" }, at, evidence },
    ],
    actions: [{ ...by, at, revision: cited, operation: "op", what: "published" }],
  });
  expect((await sql.query("SELECT run, task FROM action_log")).rows).toEqual([
    { run: "op", task: "command:note.publish" },
  ]);
  const correction = {
    ...note,
    id: newSubjectId(),
    version: 0,
    corrects: { id: note.id, revision: cited },
  };
  expect(
    await store.save(workspace, {
      note: correction,
      revision: { ...revision, id: newSubjectId(), body: { title: "A fix", text: "Two." } },
    }),
  ).toBe(true);
  const change = sql.query(
    "UPDATE note SET version=version+1,corrects_id=NULL,corrects_revision=NULL WHERE id=$1",
    [correction.id],
  );
  expect((await rejectionOf(change)).message).toContain("never changed");
  const fresh = newSubjectId();
  for (const target of [null, fresh]) {
    const invalid = sql.query(
      "INSERT INTO note (workspace,id,version,corrects_id,corrects_revision) VALUES ($1,$2,1,$3,$4)",
      [workspace, fresh, target, cited],
    );
    expect(await rejectionOf(invalid)).toMatchObject({ code: "23514" });
  }
});

it("keeps a titled version as one Markdown document, reads older rows as they are, and erases both", async () => {
  const { sql, workspace, by, note, revision } = await seed(
    DOCUMENTS,
    "2026-11-18T14:00:00.000Z",
    1,
  );
  const store = sqlNotes(sql);
  const body = {
    title: 'Launch: "spring" #1',
    topics: ["Spring collection"],
    aliases: ["Spring drop"],
    effective: { from: "2026-03-01" },
    text: "# Why\n\n---\n\nThe samples were late.  \n",
  };
  const next = { id: newSubjectId(), ...by, base: null, body };
  expect(await store.save(workspace, { note, revision: next })).toBe(true);
  const rows = async () => (await sql.query("SELECT body FROM note_revision ORDER BY seq")).rows;
  expect(await rows()).toEqual([
    { body: { text: "One." } },
    {
      body: {
        effective: body.effective,
        document: `---
type: note
title: 'Launch: "spring" #1'
topics:
  - Spring collection
aliases:
  - Spring drop
effective:
  from: 2026-03-01
---
${body.text}`,
      },
    },
  ]);
  const [found] = await store.find(workspace, {});
  expect(found?.revisions.map((each) => each.body)).toEqual([revision.body, body]);
  await store.erase(workspace, { id: note.id, ...by, operation: newSubjectId() });
  expect(await rows()).toEqual([{ body: { text: "" } }, { body: { text: "" } }]);
  const [erased] = await store.find(workspace, {});
  expect(erased?.revisions.map((each) => each.body)).toEqual([{ text: "" }, { text: "" }]);
});
