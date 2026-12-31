// Business events in Postgres (concept/business-context.md#events).
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql, windowBounds } from "../db/sql.ts";
import { newSubjectId } from "../repo/subject.ts";
import {
  asSaved,
  besideDocument,
  EventColumn,
  eventToSave,
  isTitleDerived,
  savedEvent,
} from "./document.ts";
import type { Event } from "./event.ts";
import {
  inCalendar,
  type EventRecord,
  type EventRemoveSave,
  type EventSave,
  type EventStore,
} from "./store.ts";

/** The original tables created by an earlier schema change, kept for older databases to upgrade from. */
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

/** Moves business_event and business_event_revision to a single-workspace schema, keeping existing rows. */
export const SINGLE_EVENT_HOME: string[] = [
  "ALTER TABLE business_event_revision DROP CONSTRAINT IF EXISTS business_event_revision_workspace_event_fkey",
  "ALTER TABLE business_event_revision DROP CONSTRAINT IF EXISTS business_event_revision_workspace_event_revision_key",
  "DROP INDEX IF EXISTS business_event_revision_of",
  "DROP INDEX IF EXISTS business_event_slug",
  "ALTER TABLE business_event DROP CONSTRAINT IF EXISTS business_event_pkey",
  "ALTER TABLE business_event DROP COLUMN IF EXISTS workspace",
  "ALTER TABLE business_event_revision DROP COLUMN IF EXISTS workspace",
  "ALTER TABLE business_event ADD PRIMARY KEY (id)",
  "CREATE UNIQUE INDEX IF NOT EXISTS business_event_slug ON business_event (slug) WHERE NOT removed",
  "ALTER TABLE business_event_revision ADD CONSTRAINT business_event_revision_event_fkey FOREIGN KEY (event) REFERENCES business_event (id)",
  "ALTER TABLE business_event_revision ADD CONSTRAINT business_event_revision_event_revision_key UNIQUE (event, revision)",
  "CREATE INDEX IF NOT EXISTS business_event_revision_of ON business_event_revision (event, seq DESC)",
];

/** Each revision's Markdown. Null in a removal, and in revisions from before, which are in `body`. */
export const EVENT_DOCUMENTS: string[] = [
  "ALTER TABLE business_event_revision ADD COLUMN IF NOT EXISTS document text",
];

const EventRow = Type.Object({
  id: Type.String(),
  slug: Type.String(),
  version: Type.Integer(),
  removed: Type.Boolean(),
  revision: Type.String(),
  body: Type.Union([EventColumn, Type.Null()]),
  document: Type.Union([Type.String(), Type.Null()]),
  reporter_person: Type.Union([Type.String(), Type.Null()]),
  reporter_email: Type.String(),
  reported_at: Type.String(),
  actor_person: Type.Union([Type.String(), Type.Null()]),
  actor_email: Type.String(),
  at: Type.String(),
});

const SELECT_ACTIVE = `SELECT e.id, e.slug, e.version, e.removed,
    r.revision, r.body, r.document, r.reporter_person, r.reporter_email, r.reported_at,
    r.actor_person, r.actor_email, ${instant("r.at")} AS at
  FROM business_event e
  JOIN business_event_revision r ON r.event = e.id
  WHERE NOT e.removed AND r.seq = (
    SELECT seq FROM business_event_revision WHERE event = e.id ORDER BY seq DESC LIMIT 1
  )`;

// Always check the tip, even when just an older revision matched the dates. An event with
// no end lasts one day. Recheck dates from the document when an old row has no indexed days.
const IN_WINDOW = ` AND ($1::text IS NULL OR coalesce(r.body #>> '{dates,end}',
    r.body #>> '{dates,start}', '9999-12-31') COLLATE "C" >= $1)
  AND ($2::text IS NULL OR coalesce(r.body #>> '{dates,start}', '') COLLATE "C" <= $2)
  AND ($3::timestamptz IS NULL OR r.at >= $3)
  AND ($4::timestamptz IS NULL OR r.at < $4 + interval '1 millisecond')`;

/**
 * Every version, the newest first. A change and its revision are saved together, so a revision's
 * place in its event is its version. An event removed with no removal among its revisions was set
 * aside when events.yaml was copied in, and was never what people read, so it is left out.
 */
const SELECT_HISTORY = `SELECT r.event AS id, r.slug, r.removed, r.revision, r.body, r.document,
    (row_number() OVER (PARTITION BY r.event ORDER BY r.seq))::integer AS version,
    r.reporter_person, r.reporter_email, r.reported_at, r.actor_person, r.actor_email,
    ${instant("r.at")} AS at
  FROM business_event_revision r JOIN business_event e ON e.id = r.event
  WHERE ($1::uuid IS NULL OR r.event = $1)
    AND e.removed = (SELECT removed FROM business_event_revision
                     WHERE event = e.id ORDER BY seq DESC LIMIT 1)
  ORDER BY r.seq DESC`;

function toRecord(row: ReturnType<typeof rowsOf<typeof EventRow>>[number]): EventRecord {
  return {
    id: row.id,
    slug: row.slug,
    version: row.version,
    removed: row.removed,
    revision: row.revision,
    body: row.body === null ? null : savedEvent(row.document, row.body, row.slug),
    ...(row.body !== null && isTitleDerived(row.document, row.body) && { titleDerived: true }),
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

const INSERT_EVENT = `INSERT INTO business_event (id, slug, version, removed)
  VALUES ($1, $2, 1, false)`;
/** Runs in a database update that comes before the document column, so it can't name it. */
const INSERT_OLD_REVISION = `INSERT INTO business_event_revision
  (event, revision, slug, removed, body, reporter_person, reporter_email, reported_at,
   actor_person, actor_email, at, operation)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, clock_timestamp(), $11)
  RETURNING ${instant("at")} AS at`;
const INSERT_REVISION = `INSERT INTO business_event_revision
  (event, revision, slug, removed, body, reporter_person, reporter_email, reported_at,
   actor_person, actor_email, at, operation, document)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, COALESCE($13::timestamptz, clock_timestamp()), $11, $12)
  RETURNING ${instant("at")} AS at`;
const AtRow = Type.Object({ at: Type.String() });

/**
 * Copies events from an older Dipper's events.yaml once, unless the database already owned them.
 * Rows it has without owning them are left from an export, and the file went on without them.
 */
export async function copyOldEvents(
  tx: Queries,
  events: readonly Event[] | undefined,
): Promise<void> {
  if (events === undefined) {
    return;
  }
  const owned = await tx.query("SELECT 1 FROM content_authority WHERE kind = 'events' LIMIT 1");
  if (owned.rows.length > 0) {
    return;
  }
  await tx.query("UPDATE business_event SET removed = true WHERE NOT removed");
  for (const event of events) {
    const { id: slug, added, subjectId: _s, revision: _r, updated: _u, ...body } = event;
    const id = newSubjectId();
    const revision = newSubjectId();
    await tx.query(INSERT_EVENT, [id, slug]);
    await tx.query(INSERT_OLD_REVISION, [
      id,
      revision,
      slug,
      false,
      JSON.stringify(body),
      null,
      added.by,
      added.at,
      null,
      added.by,
      null,
    ]);
  }
}

async function insertRevision(
  tx: Queries,
  id: string,
  revision: string,
  save: Pick<EventSave, "slug" | "body" | "reporter" | "actor" | "operation">,
  now?: () => Date,
): Promise<string> {
  const at = now?.().toISOString() ?? null;
  const inserted = await tx.query(INSERT_REVISION, [
    id,
    revision,
    save.slug,
    false,
    JSON.stringify(besideDocument(save.body)),
    save.reporter.person,
    save.reporter.email,
    save.reporter.at,
    save.actor.person,
    save.actor.email,
    save.operation,
    eventToSave(save.body),
    at,
  ]);
  return rowsOf(AtRow, inserted.rows)[0]?.at ?? at ?? new Date().toISOString();
}

async function saveEvent(
  sql: Sql,
  save: EventSave,
  now?: () => Date,
): Promise<EventRecord | undefined> {
  return sql.transaction(async (tx) => {
    const revision = newSubjectId();
    if (save.id === undefined) {
      if (save.version !== 0) {
        return undefined;
      }
      const id = newSubjectId();
      await tx.query(INSERT_EVENT, [id, save.slug]);
      const at = await insertRevision(tx, id, revision, save, now);
      return {
        id,
        slug: save.slug,
        version: 1,
        removed: false,
        revision,
        body: asSaved(save.body, save.slug),
        reporter: save.reporter,
        actor: { ...save.actor, at },
      };
    }
    const bumped = await tx.query(
      `UPDATE business_event SET version = version + 1
       WHERE id = $1 AND version = $2 AND NOT removed
         AND (SELECT revision FROM business_event_revision
              WHERE event = $1 ORDER BY seq DESC LIMIT 1) = $3
       RETURNING version`,
      [save.id, save.version, save.expectedRevision ?? null],
    );
    if (bumped.rows.length === 0) {
      return undefined;
    }
    const at = await insertRevision(tx, save.id, revision, save, now);
    return {
      id: save.id,
      slug: save.slug,
      version: save.version + 1,
      removed: false,
      revision,
      body: asSaved(save.body, save.slug),
      reporter: save.reporter,
      actor: { ...save.actor, at },
    };
  });
}

async function removeEvent(
  sql: Sql,
  save: EventRemoveSave,
  now?: () => Date,
): Promise<EventRecord | undefined> {
  return sql.transaction(async (tx) => {
    const bumped = await tx.query(
      `UPDATE business_event SET version = version + 1, removed = true
       WHERE id = $1 AND version = $2 AND NOT removed
         AND (SELECT revision FROM business_event_revision
              WHERE event = $1 ORDER BY seq DESC LIMIT 1) = $3
       RETURNING version`,
      [save.id, save.version, save.expectedRevision],
    );
    if (bumped.rows.length === 0) {
      return undefined;
    }
    const revision = newSubjectId();
    const stamped = now?.().toISOString() ?? null;
    const inserted = await tx.query(INSERT_REVISION, [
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
      null,
      stamped,
    ]);
    const at = rowsOf(AtRow, inserted.rows)[0]?.at ?? stamped ?? new Date().toISOString();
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

export function sqlEvents(sql: Sql, now?: () => Date): EventStore {
  return {
    list: async (which) => {
      if (which?.history === true) {
        const { rows } = await sql.query(SELECT_HISTORY, [which.id ?? null]);
        return rowsOf(EventRow, rows).map(toRecord);
      }
      const { rows } = await (which
        ? sql.query(SELECT_ACTIVE + IN_WINDOW, windowBounds(which.window))
        : sql.query(SELECT_ACTIVE));
      const records = rowsOf(EventRow, rows).map(toRecord);
      return which ? records.filter((record) => inCalendar(record, which.window)) : records;
    },
    save: async (save) => saveEvent(sql, save, now),
    remove: async (save) => removeEvent(sql, save, now),
  };
}
