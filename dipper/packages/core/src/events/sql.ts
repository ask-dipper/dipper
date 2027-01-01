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
import {
  inCalendar,
  type EventRecord,
  type EventRemoveSave,
  type EventSave,
  type EventStore,
} from "./store.ts";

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
const INSERT_REVISION = `INSERT INTO business_event_revision
  (event, revision, slug, removed, body, reporter_person, reporter_email, reported_at,
   actor_person, actor_email, at, operation, document)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, clock_timestamp(), $11, $12)
  RETURNING ${instant("at")} AS at`;
const AtRow = Type.Object({ at: Type.String() });

async function insertRevision(
  tx: Queries,
  id: string,
  revision: string,
  save: Pick<EventSave, "slug" | "body" | "reporter" | "actor" | "operation">,
): Promise<string> {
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
  ]);
  return rowsOf(AtRow, inserted.rows)[0]?.at ?? new Date().toISOString();
}

async function saveEvent(sql: Sql, save: EventSave): Promise<EventRecord | undefined> {
  return sql.transaction(async (tx) => {
    const revision = newSubjectId();
    if (save.id === undefined) {
      if (save.version !== 0) {
        return undefined;
      }
      const id = newSubjectId();
      await tx.query(INSERT_EVENT, [id, save.slug]);
      const at = await insertRevision(tx, id, revision, save);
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
    const at = await insertRevision(tx, save.id, revision, save);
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

async function removeEvent(sql: Sql, save: EventRemoveSave): Promise<EventRecord | undefined> {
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

export function sqlEvents(sql: Sql): EventStore {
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
    save: async (save) => saveEvent(sql, save),
    remove: async (save) => removeEvent(sql, save),
  };
}
