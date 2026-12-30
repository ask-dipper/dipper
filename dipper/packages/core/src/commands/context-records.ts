// Translate published database records into the same documents the Git reader produces.
// Access decisions stay with each owner. No filtering by the user's search words happens here.
import type { Person } from "../access/access.ts";
import type { ContextDocument } from "../chat/context-documents.ts";
import type { Context } from "../command.ts";
import { canSeeEvent } from "../events/file.ts";
import { eventViewOf, type EventRecord } from "../events/store.ts";
import { kept } from "../kept.ts";
import { lastPublished, liveRevision, publicationOf } from "../notes/history.ts";
import type { NoteView } from "../notes/schema.ts";
import { subjectIdOf } from "../repo/subject.ts";
import type { DocumentWindow } from "../schema/document.ts";
import { openDesk, openVersions, viewsOf, type Selection } from "./note-access.ts";
import type { SubjectResolver } from "./subjects.ts";

export interface ReadOptions {
  readonly history: boolean;
  readonly window?: DocumentWindow;
  readonly id?: string;
  readonly knownAt?: string;
  readonly resolve: SubjectResolver;
  readonly unavailable: (reason: string) => void;
}

function asRecorded(note: NoteView): NoteView {
  // A subject's present name and whether its current definition differs aren't historical facts.
  const { subjects, evidence, evidenceLabels: _labels, ...rest } = note;
  return {
    ...rest,
    subjects: subjects.map(({ id, kind }) => ({ kind, id, name: id })),
    ...(evidence && {
      evidence: evidence.map((link) => {
        if (link.kind !== "analysis") {
          return link;
        }
        const { changed: _changed, ...atTheTime } = link;
        return atTheTime;
      }),
    }),
  };
}

function linksOf({ corrects, correctedBy, supersededBy }: NoteView) {
  return {
    ...(corrects && { corrects: `note:${corrects.id}`, correctsRevision: corrects.revision }),
    ...(correctedBy !== undefined && correctedBy.length > 0 && { corrected: true as const }),
    ...(supersededBy && {
      supersededBy: `note:${supersededBy.id}`,
      supersededByRevision: supersededBy.revision,
    }),
  };
}

function written(view: NoteView, past: boolean): ContextDocument {
  const note = past ? asRecorded(view) : view;
  const {
    id,
    revision,
    topics = [],
    aliases = [],
    text,
    title,
    state,
    subjects,
    effective,
    publishedAt,
    author,
  } = note;
  if (state === "erased" || state === "draft") {
    throw new Error("A private revision reached shared context.");
  }
  return {
    id: `note:${id}`,
    revision,
    type: "note",
    title,
    text,
    topics,
    aliases,
    excerpt: "",
    source: "Workspace notes",
    activation: "on_demand",
    state,
    author,
    note,
    ...(publishedAt !== undefined && { at: publishedAt }),
    ...effective,
    subjects: past ? subjects.map(({ kind, id: key }) => ({ kind, id: key })) : subjects,
    ...linksOf(note),
  };
}

function published(open: Selection): Selection[] {
  const { note } = open;
  return note.revisions
    .toReversed()
    .filter((version) => publicationOf(note, version.id) !== undefined)
    .map((revision) => ({ ...open, revision }));
}

function noteQuery({ id, knownAt, window }: ReadOptions) {
  const key = id === undefined ? undefined : subjectIdOf(id.slice("note:".length));
  if (id !== undefined && key === undefined) {
    return undefined;
  }
  return {
    ...(knownAt !== undefined && { knownAt }),
    ...(key !== undefined && { ids: [key] }),
    ...(window && { published: window }),
  };
}

export async function noteRecords(
  context: Context,
  options: ReadOptions,
): Promise<ContextDocument[]> {
  const query = noteQuery(options);
  if (query === undefined) {
    return [];
  }
  const { resolve, history, knownAt } = options;
  const desk = await openDesk(context, resolve);
  const select = history ? lastPublished : liveRevision;
  const found = await openVersions(desk, query, (note) => (note.erased ? undefined : select(note)));
  const selected = history ? found.open.flatMap(published) : found.open;
  // A correction can be outside the requested days. In that case use the normal link lookups.
  const loaded = !query.ids && !query.published ? found.loaded : undefined;
  const views = await viewsOf(desk, selected, knownAt === undefined, knownAt, loaded);
  return views.map((note) => written(note, knownAt !== undefined));
}

export async function brandRecords(
  context: Context,
  options: ReadOptions,
): Promise<ContextDocument[]> {
  if (options.id !== undefined && options.id !== "brand:brief") {
    return [];
  }
  const store = kept(context.brandContext, "The brand context is");
  const past = options.history && context.person.admin;
  const versions = await store.history(past ? Number.MAX_SAFE_INTEGER : 1);
  if (options.history && !past) {
    options.unavailable("Only admins may read earlier versions of the brand context.");
  }
  return versions.map(({ version, by, at, title, topics = [], aliases = [], text }, index) => ({
    id: "brand:brief",
    type: "brand",
    title,
    text,
    topics,
    aliases,
    at,
    revision: String(version),
    ...(by !== null && { author: by }),
    source: "Brand context",
    activation: "always",
    state: index === 0 ? "published" : "replaced",
    subjects: [],
    excerpt: "",
  }));
}

function dated(record: EventRecord, current: EventRecord): ContextDocument {
  const event = eventViewOf(record);
  const { title, topics = [], aliases = [], text = "", dates } = event;
  const { id, revision, actor } = record;
  return {
    id: `event:${id}`,
    type: "event",
    revision,
    title,
    text,
    topics,
    aliases,
    excerpt: "",
    source: "Company calendar",
    activation: "on_demand",
    author: actor.email,
    at: actor.at,
    state: current.removed ? "withdrawn" : current.revision === revision ? "published" : "replaced",
    from: dates.start,
    ...(dates.end !== undefined && { to: dates.end }),
    subjects: [{ kind: "event", id, name: record.slug }],
    event,
  };
}

function removalOf(current: EventRecord, last: ContextDocument): ContextDocument {
  const { event: _event, ...rest } = last;
  return {
    ...rest,
    revision: current.revision,
    author: current.actor.email,
    at: current.actor.at,
    text: "",
    state: "withdrawn",
  };
}

/** Access to an old version requires both today's audience and the one on that version.
 * A removal has no audience of its own, so check the version it removed. */
function eventTrail(person: Person, records: EventRecord[]): ContextDocument[] {
  const [current] = records;
  if (!current) {
    return [];
  }
  const latest = current.removed ? records[1] : current;
  if (!latest?.body || !canSeeEvent(person, latest.body)) {
    return [];
  }
  const versions = records.flatMap((record) => {
    if (!record.body || !canSeeEvent(person, record.body)) {
      return [];
    }
    return [dated(record, record === latest ? current : latest)];
  });
  const [last] = versions;
  return current.removed && last ? [removalOf(current, last), ...versions] : versions;
}

export async function eventRecords(
  context: Context,
  { id, history, window }: ReadOptions,
): Promise<ContextDocument[]> {
  const store = kept(context.events, "The calendar is");
  const key = id === undefined ? undefined : subjectIdOf(id.slice("event:".length));
  if (id !== undefined && key === undefined) {
    return [];
  }
  const records = history
    ? await store.list({ history: true, ...(key !== undefined && { id: key }) })
    : await store.list(window && { window });
  const groups = Map.groupBy(
    records.filter((item) => key === undefined || item.id === key),
    (item) => item.id,
  );
  return [...groups.values()].flatMap((group) => eventTrail(context.person, group));
}
