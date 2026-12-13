import { createHash } from "node:crypto";
import { mentionsIn } from "../chat/mentions.ts";
import { visibleNotes } from "./access.ts";
import { noteContext, conversationEntries, type NoteContext, type ObjectEntry } from "./objects.ts";
import { notes as saved } from "./records.ts";
import { dataHome } from "./model.ts";
import type { Context } from "../command.ts";
import type { NoteView } from "./schema.ts";
import type { Lookup, Source } from "./evidence-schema.ts";

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function handle(id: string, version: string): string {
  return hash(id).slice(0, 16) + hash(version).slice(0, 12);
}
function objectSource({ object, fingerprint }: ObjectEntry): Source {
  const { id, title, kind, audience, canEdit } = object;
  return { id, title, kind, audience, canEdit, key: handle(id, fingerprint), status: "Current" };
}
function noteSource(note: NoteView): Source {
  const { id, title, type, audience, canEdit, status, homeTitle, approvedBy, version, at } = note;
  const key = handle(id, String(version));
  const latest = note.checks.at(-1);
  const source = {
    id,
    title,
    type,
    audience,
    canEdit,
    kind: "Note",
    home: homeTitle,
    status,
    key,
    by: latest?.by ?? approvedBy,
    at: latest?.at ?? at,
  };
  if (status === "Stale" || status === "Disputed") {
    return source;
  }
  return {
    ...source,
    body: note.body,
    ...(latest ? { evidence: latest.evidence } : {}),
    ...(latest?.expiresAt === undefined ? {} : { expiresAt: latest.expiresAt }),
  };
}

const common = new Set(
  "about after and are before can could did does explain for from has have how into more our please see show that the their them there these this was what when where which why with would you your".split(
    " ",
  ),
);
function words(text: string): Set<string> {
  const all = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(
    all
      .filter((word) => !common.has(word))
      .map((word) => (word.length > 4 ? word.replace(/s$/u, "") : word)),
  );
}
function rank(note: NoteView, terms: Set<string>): number {
  const names = words(note.title);
  const body = words(note.body);
  let total = 0;
  for (const word of terms) {
    if (names.has(word)) {
      total += 3;
    } else if (body.has(word)) {
      total += 1;
    }
  }
  return total;
}
function named(input: Lookup): Set<string> {
  const scope = new Set(input.scope);
  const app = input.scope?.find((id) => id.startsWith("app:"))?.slice(4);
  for (const { kind, id } of mentionsIn(input.text)) {
    if (kind === "component" && app !== undefined) {
      scope.add(`component:${app}:${id}`);
    } else {
      scope.add(kind === "context" ? id : `${kind}:${id}`);
    }
  }
  for (const [, id] of input.text.matchAll(/(?:^|\s)@([a-z]+:[\w.:-]+)/gu)) {
    if (id !== undefined) {
      scope.add(id.replace(/\.$/u, ""));
    }
  }
  return scope;
}

function inScope(note: NoteView, ids: Set<string>): boolean {
  return note.home === "personal" || note.home === "standalone" || ids.has(note.home);
}
/** No edges are followed. A component has one owner app. A private link to another
 * item is never permission to read, cite or instruct the agent from that item. */
export async function resolveNotes(ctx: Context, input: Lookup): Promise<Source[]> {
  const ids = named(input);
  if ([...ids].some((id) => !id.startsWith("conversation:"))) {
    const full = await noteContext(ctx, [...ids].some(dataHome));
    return select(full, input, ids, visibleNotes(full));
  }
  // Most turns have only the current conversation in scope. A note on
  // some other object cannot apply here, even if another note links to it.
  const records = saved.list(ctx);
  const scope: NoteContext = { ...ctx, objects: new Map() };
  if (!records.some((record) => ids.has(record.current.home))) {
    return select(scope, input, ids, visibleNotes(scope, records));
  }
  const conversations = await conversationEntries(ctx, ids);
  const live = { ...ctx, objects: new Map(conversations.map((e) => [e.object.id, e])) };
  return select(live, input, ids, visibleNotes(live));
}

function select(ctx: NoteContext, input: Lookup, ids: Set<string>, notes: NoteView[]): Source[] {
  for (const note of notes) {
    if (ids.has(note.id)) {
      ids.add(note.home);
    }
  }
  for (const id of ids) {
    const parent = ctx.objects.get(id)?.object.parent;
    if (parent !== undefined) {
      ids.add(parent);
    }
  }
  const scoped = [...ctx.objects.values()]
    .filter((e) => e.object.kind !== "Conversation" && ids.has(e.object.id))
    .map(objectSource);
  const explicit = notes.filter((n) => ids.has(n.id));
  const others = notes.filter((n) => !ids.has(n.id) && inScope(n, ids));
  const always = others.filter((n) => n.inclusion === "Always include");
  const terms = words(input.text);
  const references = others
    .filter((n) => n.inclusion === "Reference")
    .map((note) => ({ note, score: rank(note, terms) }))
    .filter((row) => row.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((row) => row.note);
  return [
    ...explicit.map(noteSource),
    ...scoped,
    ...always.map(noteSource),
    ...references.map(noteSource),
  ];
}

function current(source: Source, key: string): Source {
  if (key === source.key || source.status === "Disputed" || source.status === "Stale") {
    return source;
  }
  const { body, evidence, expiresAt, ...identity } = source;
  return { ...identity, status: "Changed" };
}
/** Resolve opaque tokens against today's authorised set. Don't substitute a newer
 * revision as evidence of what an earlier answer used. */
export function citationSources(ctx: NoteContext, keys: string[]): Source[] {
  const sources = [
    ...visibleNotes(ctx).map(noteSource),
    ...[...ctx.objects.values()].map(objectSource),
  ];
  const byId = new Map(sources.map((s) => [s.key.slice(0, 16), s]));
  const selected = new Map<string, Source>();
  for (const key of keys) {
    const match = byId.get(key.slice(0, 16));
    if (match && !selected.has(key)) {
      selected.set(key, { ...current(match, key), key });
    }
  }
  return [...selected.values()];
}
export function mentionTargets(ctx: NoteContext): { id: string; kind: string; title: string }[] {
  return [
    ...visibleNotes(ctx).map(({ id, title }) => ({ id, title, kind: "Note" })),
    ...[...ctx.objects.values()].map(({ object: { id, title, kind } }) => ({ id, title, kind })),
  ];
}
