// Business events and single-authority markers in Postgres.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { newSubjectId } from "../repo/subject.ts";
import type { ContentAuthority } from "./store.ts";
import {
  AuthorityKind,
  EventBody,
  type EventImportSave,
  type EventRecord,
  type EventRemoveSave,
  type EventSave,
  type EventStore,
} from "./store.ts";

export const EVENT_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS content_authority (
    workspace uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('events', 'brief')),
    source_commit text,
    file_hash text NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamptz NOT NULL,
    PRIMARY KEY (workspace, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS business_event (
    workspace uuid NOT NULL,
    id uuid NOT NULL,
    slug text NOT NULL,
    version integer NOT NULL,
    removed boolean NOT NULL DEFAULT false,
    PRIMARY KEY (workspace, id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS business_event_slug
    ON business_event (workspace, slug) WHERE NOT removed`,
  `CREATE TABLE IF NOT EXISTS business_event_revision (
    seq bigserial PRIMARY KEY,
    workspace uuid NOT NULL,
    event uuid NOT NULL,
    revision uuid NOT NULL,
    slug text NOT NULL,
    removed boolean NOT NULL DEFAULT false,
    body jsonb,
    reporter_person uuid,
    reporter_email text NOT NULL,
    reported_at text NOT NULL,
    actor_person uuid,
    actor_email text NOT NULL,
    at timestamptz NOT NULL,
    operation text,
    UNIQUE (workspace, event, revision),
    FOREIGN KEY (workspace, event) REFERENCES business_event (workspace, id)
  )`,
  `CREATE INDEX IF NOT EXISTS business_event_revision_of
    ON business_event_revision (workspace, event, seq DESC)`,
];

const AuthorityRow = Type.Object({
  kind: AuthorityKind,
  sourceCommit: Type.Union([Type.String(), Type.Null()]),
  fileHash: Type.String(),
  person: Type.String(),
  email: Type.String(),
  at: Type.String(),
});

const EventRow = Type.Object({
  id: Type.String(),
  slug: Type.String(),
  version: Type.Integer(),
  removed: Type.Boolean(),
  revision: Type.String(),
  body: Type.Union([EventBody, Type.Null()]),
  reporter_person: Type.Union([Type.String(), Type.Null()]),
  reporter_email: Type.String(),
  reported_at: Type.String(),
  actor_person: Type.Union([Type.String(), Type.Null()]),
  actor_email: Type.String(),
  at: Type.String(),
});

const SELECT_ACTIVE = `SELECT e.id, e.slug, e.version, e.removed,
    r.revision, r.body, r.reporter_person, r.reporter_email, r.reported_at,
    r.actor_person, r.actor_email, ${instant("r.at")} AS at
  FROM business_event e
  JOIN LATERAL (
    SELECT revision, body, reporter_person, reporter_email, reported_at,
           actor_person, actor_email, at
    FROM business_event_revision
    WHERE workspace = e.workspace AND event = e.id
    ORDER BY seq DESC LIMIT 1
  ) r ON true
  WHERE e.workspace = $1 AND NOT e.removed`;

function toRecord(row: ReturnType<typeof rowsOf<typeof EventRow>>[number]): EventRecord {
  return {
    id: row.id,
    slug: row.slug,
    version: row.version,
    removed: row.removed,
    revision: row.revision,
    body: row.body,
    reporter: {
      person: row.reporter_person,
      email: row.reporter_email,
      at: row.reported_at,
    },
    actor: {
      person: row.actor_person,
      email: row.actor_email,
      at: row.at,
    },
  };
}

const INSERT_EVENT = `INSERT INTO business_event (workspace, id, slug, version, removed)
  VALUES ($1, $2, $3, 1, false)`;
const INSERT_REVISION = `INSERT INTO business_event_revision
  (workspace, event, revision, slug, removed, body, reporter_person, reporter_email, reported_at,
   actor_person, actor_email, at, operation)
  VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, clock_timestamp(), $12)
  RETURNING ${instant("at")} AS at`;
const AtRow = Type.Object({ at: Type.String() });

async function readAuthority(
  sql: Queries,
  workspace: string,
  kind: AuthorityKind,
): Promise<ContentAuthority | undefined> {
  const { rows } = await sql.query(
    `SELECT kind, source_commit AS "sourceCommit", file_hash AS "fileHash",
            person, email, ${instant("at")} AS at
     FROM content_authority WHERE workspace = $1 AND kind = $2`,
    [workspace, kind],
  );
  return rowsOf(AuthorityRow, rows)[0];
}

async function insertRevision(
  tx: Queries,
  workspace: string,
  id: string,
  revision: string,
  save: Pick<EventSave, "slug" | "body" | "reporter" | "actor" | "operation">,
): Promise<string> {
  const inserted = await tx.query(INSERT_REVISION, [
    workspace,
    id,
    revision,
    save.slug,
    false,
    JSON.stringify(save.body),
    save.reporter.person,
    save.reporter.email,
    save.reporter.at,
    save.actor.person,
    save.actor.email,
    save.operation,
  ]);
  return rowsOf(AtRow, inserted.rows)[0]?.at ?? new Date().toISOString();
}

async function saveEvent(
  sql: Sql,
  workspace: string,
  save: EventSave,
): Promise<EventRecord | undefined> {
  return sql.transaction(async (tx) => {
    const revision = newSubjectId();
    if (save.id === undefined) {
      if (save.version !== 0) {
        return undefined;
      }
      const id = newSubjectId();
      await tx.query(INSERT_EVENT, [workspace, id, save.slug]);
      const at = await insertRevision(tx, workspace, id, revision, save);
      return {
        id,
        slug: save.slug,
        version: 1,
        removed: false,
        revision,
        body: save.body,
        reporter: save.reporter,
        actor: { ...save.actor, at },
      };
    }
    const bumped = await tx.query(
      `UPDATE business_event SET version = version + 1
       WHERE workspace = $1 AND id = $2 AND version = $3 AND NOT removed
         AND (SELECT revision FROM business_event_revision
              WHERE workspace = $1 AND event = $2 ORDER BY seq DESC LIMIT 1) = $4
       RETURNING version`,
      [workspace, save.id, save.version, save.expectedRevision ?? null],
    );
    if (bumped.rows.length === 0) {
      return undefined;
    }
    const at = await insertRevision(tx, workspace, save.id, revision, save);
    return {
      id: save.id,
      slug: save.slug,
      version: save.version + 1,
      removed: false,
      revision,
      body: save.body,
      reporter: save.reporter,
      actor: { ...save.actor, at },
    };
  });
}

async function removeEvent(
  sql: Sql,
  workspace: string,
  save: EventRemoveSave,
): Promise<EventRecord | undefined> {
  return sql.transaction(async (tx) => {
    const bumped = await tx.query(
      `UPDATE business_event SET version = version + 1, removed = true
       WHERE workspace = $1 AND id = $2 AND version = $3 AND NOT removed
         AND (SELECT revision FROM business_event_revision
              WHERE workspace = $1 AND event = $2 ORDER BY seq DESC LIMIT 1) = $4
       RETURNING version`,
      [workspace, save.id, save.version, save.expectedRevision],
    );
    if (bumped.rows.length === 0) {
      return undefined;
    }
    const revision = newSubjectId();
    const inserted = await tx.query(INSERT_REVISION, [
      workspace,
      save.id,
      revision,
      save.slug,
      true,
      null,
      save.reporter.person,
      save.reporter.email,
      save.reporter.at,
      save.actor.person,
      save.actor.email,
      save.operation,
    ]);
    const at = rowsOf(AtRow, inserted.rows)[0]?.at ?? new Date().toISOString();
    return {
      id: save.id,
      slug: save.slug,
      version: save.version + 1,
      removed: true,
      revision,
      body: null,
      reporter: save.reporter,
      actor: { ...save.actor, at },
    };
  });
}

async function importEvents(sql: Sql, workspace: string, save: EventImportSave): Promise<boolean> {
  return sql.transaction(async (tx) => {
    const marked = await tx.query(
      `INSERT INTO content_authority (workspace, kind, source_commit, file_hash, person, email, at)
       VALUES ($1, 'events', $2, $3, $4, $5, clock_timestamp())
       ON CONFLICT (workspace, kind) DO NOTHING RETURNING kind`,
      [workspace, save.sourceCommit, save.fileHash, save.actor.person, save.actor.email],
    );
    if (marked.rows.length === 0) {
      return false;
    }
    for (const event of save.events) {
      const { id: slug, added, subjectId: _s, revision: _r, updated: _u, ...body } = event;
      const id = newSubjectId();
      const revision = newSubjectId();
      await tx.query(INSERT_EVENT, [workspace, id, slug]);
      await tx.query(INSERT_REVISION, [
        workspace,
        id,
        revision,
        slug,
        false,
        JSON.stringify(body),
        null,
        added.by,
        added.at,
        save.actor.person,
        save.actor.email,
        save.operation,
      ]);
    }
    return true;
  });
}

export function sqlEvents(sql: Sql): EventStore {
  return {
    authority: async (workspace, kind) => readAuthority(sql, workspace, kind),
    list: async (workspace) =>
      rowsOf(EventRow, (await sql.query(SELECT_ACTIVE, [workspace])).rows).map(toRecord),
    save: async (workspace, save) => saveEvent(sql, workspace, save),
    remove: async (workspace, save) => removeEvent(sql, workspace, save),
    importAll: async (workspace, save) => importEvents(sql, workspace, save),
    setAuthority: async (workspace, { kind, sourceCommit, fileHash, person, email }) =>
      (
        await sql.query(
          `INSERT INTO content_authority (workspace, kind, source_commit, file_hash, person, email, at)
           VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())
           ON CONFLICT (workspace, kind) DO NOTHING RETURNING kind`,
          [workspace, kind, sourceCommit, fileHash, person, email],
        )
      ).rows.length > 0,
    clearAuthority: async (workspace, kind) => {
      await sql.query("DELETE FROM content_authority WHERE workspace = $1 AND kind = $2", [
        workspace,
        kind,
      ]);
    },
  };
}
