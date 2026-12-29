// Structured business events in the workspace's database (concept/business-context.md#events).
// Each event has a permanent UUID (for notes and subjects), a human-readable slug, append-only
// revisions, and distinct reporter vs actor attribution.
import Type, { type Static } from "typebox";
import { newSubjectId } from "../repo/subject.ts";
import { strict } from "../strict.ts";
import { EventDates, EventDraft, EventType, type Event } from "./event.ts";

export const EventBody = Type.Object(
  {
    type: EventType,
    title: EventDraft.properties.title,
    dates: EventDates,
    scope: EventDraft.properties.scope,
    link: EventDraft.properties.link,
    access: EventDraft.properties.access,
  },
  strict,
);
export type EventBody = Static<typeof EventBody>;

export interface EventRecord {
  readonly id: string;
  readonly slug: string;
  readonly version: number;
  readonly removed: boolean;
  readonly revision: string;
  readonly body: EventBody | null;
  readonly reporter: {
    readonly person: string | null;
    readonly email: string;
    readonly at: string;
  };
  readonly actor: {
    readonly person: string | null;
    readonly email: string;
    readonly at: string;
  };
}

export interface EventSave {
  /** Existing permanent ID when updating; omitted when creating a new event. */
  readonly id?: string;
  readonly slug: string;
  /** Expected current version (0 for new). */
  readonly version: number;
  /** Expected current revision when updating. */
  readonly expectedRevision?: string;
  readonly body: EventBody;
  readonly reporter: {
    readonly person: string | null;
    readonly email: string;
    readonly at: string;
  };
  readonly actor: {
    readonly person: string | null;
    readonly email: string;
  };
  readonly operation: string | null;
}

export interface EventRemoveSave {
  readonly id: string;
  readonly slug: string;
  readonly version: number;
  readonly expectedRevision: string;
  readonly reporter: {
    readonly person: string | null;
    readonly email: string;
    readonly at: string;
  };
  readonly actor: {
    readonly person: string | null;
    readonly email: string;
  };
  readonly operation: string | null;
}

export interface EventStore {
  readonly list: () => Promise<EventRecord[]>;
  readonly save: (save: EventSave) => Promise<EventRecord | undefined>;
  readonly remove: (save: EventRemoveSave) => Promise<EventRecord | undefined>;
}

/** Projects an active database record into the Event view returned by event.list / event.publish. */
export function eventViewOf(record: EventRecord): Event {
  if (record.body === null) {
    throw new Error(`Removed event ${record.id} has no body.`);
  }
  return {
    id: record.slug,
    ...record.body,
    added: { by: record.reporter.email, at: record.reporter.at },
    subjectId: record.id,
    revision: record.revision,
    updated: { by: record.actor.email, at: record.actor.at },
  };
}

function saveMemoryEvent(
  table: Map<string, EventRecord>,
  save: EventSave,
  now: string,
): EventRecord | undefined {
  if (save.id === undefined) {
    const taken = [...table.values()].some((r) => !r.removed && r.slug === save.slug);
    if (taken || save.version !== 0) {
      return undefined;
    }
    const record: EventRecord = {
      id: newSubjectId(),
      slug: save.slug,
      version: 1,
      removed: false,
      revision: newSubjectId(),
      body: save.body,
      reporter: save.reporter,
      actor: { ...save.actor, at: now },
    };
    table.set(record.id, record);
    return record;
  }
  const before = table.get(save.id);
  if (
    before === undefined ||
    before.removed ||
    before.version !== save.version ||
    before.revision !== save.expectedRevision
  ) {
    return undefined;
  }
  const next: EventRecord = {
    ...before,
    version: before.version + 1,
    revision: newSubjectId(),
    body: save.body,
    actor: { ...save.actor, at: now },
  };
  table.set(next.id, next);
  return next;
}

function removeMemoryEvent(
  table: Map<string, EventRecord>,
  save: EventRemoveSave,
  now: string,
): EventRecord | undefined {
  const before = table.get(save.id);
  if (
    before === undefined ||
    before.removed ||
    before.version !== save.version ||
    before.revision !== save.expectedRevision
  ) {
    return undefined;
  }
  const next: EventRecord = {
    ...before,
    version: before.version + 1,
    removed: true,
    revision: newSubjectId(),
    body: null,
    actor: { ...save.actor, at: now },
  };
  table.set(next.id, next);
  return next;
}

/** In-memory event store for a Dipper with no database and for tests. */
export function memoryEvents(clock: () => Date = () => new Date()): EventStore {
  const table = new Map<string, EventRecord>();
  return {
    list: async () => Promise.resolve([...table.values()].filter((record) => !record.removed)),
    save: async (save) => Promise.resolve(saveMemoryEvent(table, save, clock().toISOString())),
    remove: async (save) => Promise.resolve(removeMemoryEvent(table, save, clock().toISOString())),
  };
}
