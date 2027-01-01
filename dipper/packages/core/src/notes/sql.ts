// Notes in the stack's Postgres. The tables refuse to rewrite history, whatever the code asks.
// Every key starts with the workspace, so a row can't join another workspace's note.
import Type from "typebox";
import { Value } from "typebox/value";
import { readBody, StoredBody, writeBody } from "./document.ts";
import { audienceOf } from "./history.ts";
import { EvidenceLink } from "./schema.ts";
import { instant, rowsOf, type Queries, type Sql, windowBounds } from "../db/sql.ts";
import { SubjectRef } from "../repo/subject.ts";
import {
  Erasure,
  type ErasureSave,
  NoteAction,
  NoteRevision,
  type NoteFilter,
  type NoteRecord,
  type NoteSave,
  type NoteStore,
  Supersession,
  type SupersessionSave,
  Withdrawal,
  type WithdrawalSave,
} from "./store.ts";

// These ISO days sort in calendar order regardless of the database locale. Keep these expressions
// in step with the indexes in tables/baseline.ts. A missing end leaves that side open. Publication times
// are displayed to the millisecond, so the last millisecond includes its fractional part.
const CANDIDATES = ` AND n.id IN (
  SELECT p.note FROM note_action p JOIN note_revision r
    ON p.workspace = r.workspace AND p.note = r.note AND p.revision = r.id
  WHERE p.workspace = $1
    AND ($5::text IS NULL OR coalesce(r.body #>> '{effective,to}', '9999-12-31') COLLATE "C" >= $5)
    AND ($6::text IS NULL OR coalesce(r.body #>> '{effective,from}', '') COLLATE "C" <= $6)
    AND ($7::timestamptz IS NULL OR p.at >= $7)
    AND ($8::timestamptz IS NULL OR p.at < $8 + interval '1 millisecond'))`;

// One statement, so a note is never read half-way through a save.
const FIND = `SELECT n.id, n.version, n.corrects_id, n.corrects_revision,
    (SELECT jsonb_agg(jsonb_build_object('kind', s.kind, 'id', s.id) ORDER BY s.place)
      FROM note_subject s WHERE s.workspace = n.workspace AND s.note = n.id) AS subjects,
    (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'person', r.person, 'email', r.email,
        'at', ${instant("r.at")}, 'base', r.base, 'body', r.body, 'evidence', r.evidence) ORDER BY r.seq)
      FROM note_revision r WHERE r.workspace = n.workspace AND r.note = n.id
        AND ($4::uuid[] IS NULL OR EXISTS (SELECT 1 FROM note_action q
          WHERE q.workspace = r.workspace AND q.note = r.note AND q.revision = r.id))) AS revisions,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('what', a.what, 'person', a.person,
        'email', a.email, 'at', ${instant("a.at")}, 'revision', a.revision,
        'operation', a.operation)
        ORDER BY a.seq), '[]'::jsonb)
      FROM note_action a WHERE a.workspace = n.workspace AND a.note = n.id) AS actions,
    (SELECT jsonb_build_object('revision', x.revision, 'person', x.person, 'email', x.email,
        'by', jsonb_build_object('id', x.by_note, 'revision', x.by_revision),
        'at', ${instant("x.at")}, 'operation', x.operation)
      FROM note_supersession x WHERE x.workspace = n.workspace AND x.note = n.id) AS superseded,
    (SELECT jsonb_build_object('revision', w.revision, 'person', w.person, 'email', w.email,
        'at', ${instant("w.at")}, 'operation', w.operation)
      FROM note_withdrawal w WHERE w.workspace = n.workspace AND w.note = n.id) AS withdrawn,
    (SELECT jsonb_strip_nulls(jsonb_build_object('person', e.person, 'email', e.email,
        'at', ${instant("e.at")}, 'operation', e.operation, 'audience', e.audience))
      FROM note_erasure e WHERE e.workspace = n.workspace AND e.note = n.id) AS erased
  FROM note n
  WHERE n.workspace = $1
    AND ($4::uuid[] IS NULL OR (n.corrects_id = ANY($4) AND EXISTS
      (SELECT 1 FROM note_action p WHERE p.workspace = n.workspace AND p.note = n.id)))
    AND ($2::uuid[] IS NULL OR n.id = ANY ($2))
    AND ($3::jsonb IS NULL OR EXISTS (SELECT 1 FROM note_subject s
      JOIN jsonb_to_recordset($3) AS asked (kind text, id uuid)
        ON asked.kind = s.kind AND asked.id = s.id
      WHERE s.workspace = n.workspace AND s.note = n.id))`;

const Row = Type.Object({
  id: Type.String(),
  version: Type.Integer(),
  corrects_id: Type.Union([Type.String(), Type.Null()]),
  corrects_revision: Type.Union([Type.String(), Type.Null()]),
  subjects: Type.Array(SubjectRef),
  revisions: Type.Array(
    Type.Object({ ...NoteRevision.properties, body: StoredBody, evidence: Type.Unknown() }),
  ),
  actions: Type.Array(NoteAction),
  superseded: Type.Union([Supersession, Type.Null()]),
  withdrawn: Type.Union([Withdrawal, Type.Null()]),
  erased: Type.Union([Erasure, Type.Null()]),
});

async function find(
  sql: Queries,
  workspace: string,
  { ids, subjects, correcting, published }: NoteFilter,
): Promise<NoteRecord[]> {
  const about = subjects === undefined ? null : JSON.stringify(subjects);
  const keys = [workspace, ids ?? null, about, correcting ?? null];
  const { rows } = await (published
    ? sql.query(FIND + CANDIDATES, [...keys, ...windowBounds(published)])
    : sql.query(FIND, keys));
  // Check links separately. A damaged or unrecognized link can't close the note or its siblings.
  return rowsOf(Row, rows).map(
    ({ corrects_id, corrects_revision, superseded, withdrawn, erased, ...row }) => ({
      ...(corrects_id !== null &&
        corrects_revision !== null && {
          corrects: { id: corrects_id, revision: corrects_revision },
        }),
      ...row,
      ...(superseded && { superseded }),
      ...(withdrawn && { withdrawn }),
      ...(erased && { erased }),
      revisions: row.revisions.map(({ evidence, body, ...kept }) => {
        const revision = { ...kept, body: readBody(body) };
        const links = Value.Check(Type.Array(Type.Unknown()), evidence)
          ? evidence
              .slice(0, 20)
              .filter((link): link is EvidenceLink => Value.Check(EvidenceLink, link))
          : [];
        return links.length ? { ...revision, evidence: links } : revision;
      }),
    }),
  );
}

const ADD = `INSERT INTO note (workspace, id, version, corrects_id, corrects_revision)
  VALUES ($1, $2, 1, $3, $4)
  ON CONFLICT DO NOTHING RETURNING id`;
const ADD_SUBJECT = `INSERT INTO note_subject (workspace, note, kind, id, place)
  VALUES ($1, $2, $3, $4, $5)`;
const BUMP = `UPDATE note SET version = version + 1
  WHERE workspace = $1 AND id = $2 AND version = $3 RETURNING id`;
const REVISION = `INSERT INTO note_revision (workspace, note, id, person, email, at, base, body, evidence)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`;
const ACTION = `INSERT INTO note_action
  (workspace, note, what, person, email, at, revision, operation)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;
// Each row is held. Even if the clock goes back, each save needs its own millisecond for knownAt.
const NOW = `SELECT ${instant(`GREATEST(date_trunc('milliseconds', clock_timestamp()),
    GREATEST(
      (SELECT max(at) FROM note_revision WHERE workspace = $1 AND note = ANY ($2::uuid[])),
      (SELECT max(at) FROM note_action WHERE workspace = $1 AND (note = ANY ($2::uuid[]) OR note IN
        (SELECT corrects_id FROM note WHERE workspace = $1 AND id = ANY ($2::uuid[])))),
      (SELECT max(at) FROM note_supersession
        WHERE workspace = $1 AND (note = ANY ($2::uuid[]) OR by_note = ANY ($2::uuid[]))),
      (SELECT max(at) FROM note_withdrawal WHERE workspace = $1 AND note = ANY ($2::uuid[])),
      (SELECT max(at) FROM note_erasure WHERE workspace = $1 AND note = ANY ($2::uuid[]))
    ) + interval '1 millisecond')`)} AS at`;
const Now = Type.Object({ at: Type.String() });

async function timeOf(tx: Queries, workspace: string, ...notes: string[]): Promise<string> {
  const [now] = rowsOf(Now, (await tx.query(NOW, [workspace, notes])).rows);
  if (now === undefined) {
    throw new Error("Postgres gave no time for a note.");
  }
  return now.at;
}

/**
 * Takes the rows of two notes that change together. Every write to more than one note starts here:
 * Postgres takes them in one order, so two writes wait for each other and never deadlock.
 */
async function hold(tx: Queries, workspace: string, ...notes: string[]): Promise<void> {
  await tx.query(
    `SELECT id FROM note WHERE workspace = $1 AND id = ANY ($2::uuid[])
      ORDER BY id FOR NO KEY UPDATE`,
    [workspace, notes],
  );
}

/** Takes the note's row, so two saves of one note follow each other. */
async function claim(tx: Queries, workspace: string, { note }: NoteSave): Promise<boolean> {
  if (note.version > 0) {
    return (await tx.query(BUMP, [workspace, note.id, note.version])).rows.length > 0;
  }
  if (
    (
      await tx.query(ADD, [
        workspace,
        note.id,
        note.corrects?.id ?? null,
        note.corrects?.revision ?? null,
      ])
    ).rows.length === 0
  ) {
    return false;
  }
  for (const [place, { kind, id }] of note.subjects.entries()) {
    await tx.query(ADD_SUBJECT, [workspace, note.id, kind, id, place]);
  }
  return true;
}

async function add(tx: Queries, workspace: string, save: NoteSave): Promise<boolean> {
  // Publication on the original takes its row. Re-read after taking both rows
  // so a concurrent publication cannot invalidate the preview.
  if (save.originalLive !== undefined && save.note.corrects) {
    const values = [workspace, save.note.corrects.id];
    await hold(tx, workspace, save.note.corrects.id, save.note.id);
    const live = await tx.query(
      `SELECT revision FROM note_action WHERE workspace=$1 AND note=$2
        AND NOT EXISTS (SELECT 1 FROM note_withdrawal WHERE workspace=$1 AND note=$2)
        AND NOT EXISTS (SELECT 1 FROM note_erasure WHERE workspace=$1 AND note=$2)
        ORDER BY seq DESC LIMIT 1`,
      values,
    );
    if (
      rowsOf(Type.Object({ revision: Type.String() }), live.rows)[0]?.revision !== save.originalLive
    ) {
      return false;
    }
  }
  if (!(await claim(tx, workspace, save))) {
    return false;
  }
  const { note, revision, action } = save;
  const at = await timeOf(tx, workspace, note.id);
  if (revision) {
    const { id, person, email, base, body } = revision;
    const values = [
      workspace,
      note.id,
      id,
      person,
      email,
      at,
      base,
      JSON.stringify(writeBody(body)),
      revision.evidence === undefined ? null : JSON.stringify(revision.evidence),
    ];
    await tx.query(REVISION, values);
  }
  if (action) {
    const { what, person, email, operation } = action;
    const values = [workspace, note.id, what, person, email, at, action.revision, operation];
    await tx.query(ACTION, values);
  }
  return true;
}

const SUPERSEDE = `INSERT INTO note_supersession
  (workspace, note, revision, by_note, by_revision, person, email, at, operation)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;

/** False when either note changed, with nothing kept of the attempt. */
async function supersede(sql: Sql, workspace: string, save: SupersessionSave): Promise<boolean> {
  const { original, replacement, person, email, operation } = save;
  const changed = new Error("A note changed.");
  try {
    await sql.transaction(async (tx) => {
      await hold(tx, workspace, original.id, replacement.id);
      for (const { id, version } of [original, replacement]) {
        if ((await tx.query(BUMP, [workspace, id, version])).rows.length === 0) {
          throw changed;
        }
      }
      const at = await timeOf(tx, workspace, original.id, replacement.id);
      const by = [replacement.id, replacement.revision, person, email];
      await tx.query(SUPERSEDE, [workspace, original.id, original.revision, ...by, at, operation]);
    });
    return true;
  } catch (error) {
    if (error === changed) {
      return false;
    }
    throw error;
  }
}

const WITHDRAW = `INSERT INTO note_withdrawal
  (workspace, note, revision, person, email, at, operation)
  VALUES ($1, $2, $3, $4, $5, $6, $7)`;

/** False when the note changed, with nothing kept of the attempt. */
async function withdraw(sql: Sql, workspace: string, save: WithdrawalSave): Promise<boolean> {
  const { note, person, email, operation } = save;
  return sql.transaction(async (tx) => {
    if ((await tx.query(BUMP, [workspace, note.id, note.version])).rows.length === 0) {
      return false;
    }
    const at = await timeOf(tx, workspace, note.id);
    await tx.query(WITHDRAW, [workspace, note.id, note.revision, person, email, at, operation]);
    return true;
  });
}

const ERASE = `INSERT INTO note_erasure (workspace, note, person, email, at, operation, audience)
  VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) ON CONFLICT (workspace, note) DO NOTHING RETURNING note`;
const REDACT = `UPDATE note_revision SET body = '{"text":""}'::jsonb, evidence = NULL
  WHERE workspace = $1 AND note = $2`;

/** Redacts every revision of the note in place. No-op when absent or already erased. */
async function erase(sql: Sql, workspace: string, save: ErasureSave): Promise<void> {
  const { id, person, email, operation } = save;
  await sql.transaction(async (tx) => {
    const found = await tx.query(
      `SELECT version FROM note WHERE workspace = $1 AND id = $2 FOR NO KEY UPDATE`,
      [workspace, id],
    );
    const row = rowsOf(Type.Object({ version: Type.Integer() }), found.rows)[0];
    if (row === undefined) {
      return;
    }
    const at = await timeOf(tx, workspace, id);
    // The row is held, so nothing is published between this reading and the redaction.
    const [note] = await find(tx, workspace, { ids: [id] });
    const audience = note && audienceOf(note);
    const kept = audience === undefined ? null : JSON.stringify(audience);
    const added = await tx.query(ERASE, [workspace, id, person, email, at, operation, kept]);
    if (added.rows.length === 0) {
      return;
    }
    await tx.query(REDACT, [workspace, id]);
    await tx.query(BUMP, [workspace, id, row.version]);
  });
}

export function sqlNotes(sql: Sql): NoteStore {
  return {
    find: async (workspace, filter) => find(sql, workspace, filter),
    save: async (workspace, save) => sql.transaction(async (tx) => add(tx, workspace, save)),
    supersede: async (workspace, save) => supersede(sql, workspace, save),
    withdraw: async (workspace, save) => withdraw(sql, workspace, save),
    erase: async (workspace, save) => erase(sql, workspace, save),
  };
}
