// Structured business events in the workspace's database (concept/business-context.md#events).
// Each event has a permanent UUID (for notes and subjects), a human-readable slug, append-only
// revisions, and distinct reporter vs actor attribution.
import { newSubjectId } from "../repo/subject.ts";
import { asSaved, type EventBody } from "./document.ts";
import { lastDay, type Event } from "./event.ts";
import { inWindow, type DocumentWindow } from "../schema/document.ts";

export interface EventRecord {
  readonly id: string;
  readonly slug: string;
  readonly version: number;
  readonly removed: boolean;
  readonly revision: string;
  readonly body: EventBody | null;
  /** The title from before documents didn't fit on one line, so what shows is made from it. */
  readonly titleDerived?: true;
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

interface EventHistory {
  readonly history: true;
  /** The event's permanent ID. Leave out for every event. */
  readonly id?: string;
}

type EventSelection = EventHistory | { readonly history?: false; readonly window: DocumentWindow };

export interface EventStore {
  /**
   * The active events. With `history`, every version of every event or of the one named, the newest
   * first, removals included. Each version names the groups it had then, and a removal names none,
   * so check who may read them version by version.
   */
  readonly list: (which?: EventSelection) => Promise<EventRecord[]>;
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
      body: asSaved(save.body, save.slug),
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
    body: asSaved(save.body, save.slug),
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

export function inCalendar({ body, actor }: EventRecord, window: DocumentWindow): boolean {
  return body !== null && inWindow(window, body.dates.start, lastDay(body), actor.at);
}

/** In-memory event store for a Dipper with no database and for tests. */
export function memoryEvents(clock: () => Date = () => new Date()): EventStore {
  const table = new Map<string, EventRecord>();
  const versions: EventRecord[] = [];
  const keep = (record: EventRecord | undefined): EventRecord | undefined => {
    if (record !== undefined) {
      versions.unshift(record);
    }
    return record;
  };
  return {
    list: async (which) =>
      Promise.resolve(
        which?.history === true
          ? versions.filter(({ id }) => which.id === undefined || id === which.id)
          : [...table.values()].filter((record) => inCalendar(record, which?.window ?? {})),
      ),
    save: async (save) =>
      Promise.resolve(keep(saveMemoryEvent(table, save, clock().toISOString()))),
    remove: async (save) =>
      Promise.resolve(keep(removeMemoryEvent(table, save, clock().toISOString()))),
  };
}
