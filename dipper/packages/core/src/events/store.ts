// Structured business events and single-authority markers (concept/business-context.md#events).
// Each event has a permanent UUID (for notes and subjects), a human-readable slug, append-only
// revisions, and distinct reporter vs actor attribution.
import Type, { type Static } from "typebox";
import { newSubjectId, SubjectId } from "../repo/subject.ts";
import { strict } from "../strict.ts";
import { EventDates, EventDraft, EventType, type Event } from "./event.ts";

export const AuthorityKind = Type.Enum(["events", "brief"]);
export type AuthorityKind = Static<typeof AuthorityKind>;

export const ContentAuthority = Type.Object(
  {
    kind: AuthorityKind,
    sourceCommit: Type.Union([Type.String(), Type.Null()]),
    fileHash: Type.String(),
    person: SubjectId,
    email: Type.String(),
    at: Type.String(),
  },
  strict,
);
export type ContentAuthority = Static<typeof ContentAuthority>;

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
    readonly person: string;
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
    readonly person: string;
    readonly email: string;
  };
  readonly operation: string | null;
}

export interface EventImportSave {
  readonly sourceCommit: string | null;
  readonly fileHash: string;
  readonly actor: { readonly person: string; readonly email: string };
  readonly operation: string | null;
  readonly events: readonly Event[];
}

export interface EventStore {
  readonly authority: (
    workspace: string,
    kind: AuthorityKind,
  ) => Promise<ContentAuthority | undefined>;
  readonly list: (workspace: string) => Promise<EventRecord[]>;
  readonly save: (workspace: string, save: EventSave) => Promise<EventRecord | undefined>;
  readonly remove: (workspace: string, save: EventRemoveSave) => Promise<EventRecord | undefined>;
  readonly importAll: (workspace: string, save: EventImportSave) => Promise<boolean>;
  readonly setAuthority: (
    workspace: string,
    authority: Omit<ContentAuthority, "at">,
  ) => Promise<boolean>;
  readonly clearAuthority: (workspace: string, kind: AuthorityKind) => Promise<void>;
}

/** Which workspace holds this content in the database, or undefined while the file still owns it. */
export async function importedWorkspace(
  events: EventStore | undefined,
  workspace: string | undefined,
  kind: AuthorityKind,
): Promise<string | undefined> {
  if (events === undefined || workspace === undefined) {
    return undefined;
  }
  return (await events.authority(workspace, kind)) === undefined ? undefined : workspace;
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

function importMemoryEvents(
  authorities: Map<string, ContentAuthority>,
  table: Map<string, EventRecord>,
  authKey: string,
  save: EventImportSave,
  now: string,
): boolean {
  if (authorities.has(authKey)) {
    return false;
  }
  authorities.set(authKey, {
    kind: "events",
    sourceCommit: save.sourceCommit,
    fileHash: save.fileHash,
    person: save.actor.person,
    email: save.actor.email,
    at: now,
  });
  for (const event of save.events) {
    const { id: slug, added, subjectId: _s, revision: _r, updated: _u, ...body } = event;
    const record: EventRecord = {
      id: newSubjectId(),
      slug,
      version: 1,
      removed: false,
      revision: newSubjectId(),
      body,
      reporter: { person: null, email: added.by, at: added.at },
      actor: { ...save.actor, at: now },
    };
    table.set(record.id, record);
  }
  return true;
}

/** In-memory event store for unit tests. */
export function memoryEvents(clock: () => Date = () => new Date()): EventStore {
  const authorities = new Map<string, ContentAuthority>();
  const workspaces = new Map<string, Map<string, EventRecord>>();
  const key = (workspace: string, kind: AuthorityKind) => `${workspace}:${kind}`;
  const tableOf = (workspace: string): Map<string, EventRecord> => {
    const table = workspaces.get(workspace) ?? new Map<string, EventRecord>();
    workspaces.set(workspace, table);
    return table;
  };
  return {
    authority: async (workspace, kind) => Promise.resolve(authorities.get(key(workspace, kind))),
    list: async (workspace) =>
      Promise.resolve([...tableOf(workspace).values()].filter((record) => !record.removed)),
    save: async (workspace, save) =>
      Promise.resolve(saveMemoryEvent(tableOf(workspace), save, clock().toISOString())),
    remove: async (workspace, save) =>
      Promise.resolve(removeMemoryEvent(tableOf(workspace), save, clock().toISOString())),
    importAll: async (workspace, save) =>
      Promise.resolve(
        importMemoryEvents(
          authorities,
          tableOf(workspace),
          key(workspace, "events"),
          save,
          clock().toISOString(),
        ),
      ),
    setAuthority: async (workspace, authority) => {
      const authKey = key(workspace, authority.kind);
      if (authorities.has(authKey)) {
        return Promise.resolve(false);
      }
      authorities.set(authKey, { ...authority, at: clock().toISOString() });
      return Promise.resolve(true);
    },
    clearAuthority: async (workspace, kind) => {
      authorities.delete(key(workspace, kind));
      return Promise.resolve();
    },
  };
}
