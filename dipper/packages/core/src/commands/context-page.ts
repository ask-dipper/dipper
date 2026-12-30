// Search only after access, history and contact masking have produced the reader's documents.
// No part of this module loads a document, assigns a score or guesses what the person meant.
import Type, { type Static } from "typebox";
import {
  Activation,
  ContextKind,
  type ContextItem,
  type ContextDocument,
} from "../chat/context-documents.ts";
import { Day } from "../dates/calendar.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { invalidInput } from "../errors.ts";
import { NotesQuery } from "../notes/schema.ts";
import { SubjectRef } from "../repo/subject.ts";
import { inWindow } from "../schema/document.ts";
import { strict } from "../strict.ts";
import { instantOf } from "./note-access.ts";
import { SubjectName } from "./subjects.ts";

export const PageOptions = {
  limit: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 100, description: "Most entries to return. Default 20." }),
  ),
  after: Type.Optional(
    Type.String({
      pattern: "^[0-9a-f]{64}$",
      description: "The preceding page's next, with the same filters.",
    }),
  ),
};
const word = Type.Optional(Type.String({ minLength: 1, maxLength: 320 }));
const clock = NotesQuery.properties.knownAt;

export const Filters = Type.Object(
  {
    contains: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2000,
        description:
          "Literal text anywhere in the title, aliases, topics or body. Case doesn't matter. Leave out to list.",
      }),
    ),
    type: Type.Optional(Type.Exclude(ContextKind, Type.Literal("preference"))),
    topic: word,
    author: word,
    source: word,
    activation: Type.Optional(Activation),
    subject: Type.Optional(
      Type.Union([SubjectRef, SubjectName], {
        description:
          "One subject by permanent ID or current name. A metric is a member, e.g. orders.count.",
      }),
    ),
    from: Type.Optional(
      Type.String({
        ...Day,
        description: "First day covered, inclusive. Undated documents also match.",
      }),
    ),
    to: Type.Optional(Type.String({ ...Day, description: "Last day covered, inclusive." })),
    since: Type.Optional(
      Type.String({ ...clock, description: "Recorded at or after this UTC instant." }),
    ),
    until: Type.Optional(
      Type.String({ ...clock, description: "Recorded at or before this UTC instant." }),
    ),
    ...PageOptions,
  },
  strict,
);
export const Search = Type.Object(
  {
    ...Filters.properties,
    grep: Type.Optional(
      Type.Array(Type.String({ maxLength: 4096 }), {
        minItems: 1,
        maxItems: 64,
        description:
          'Arguments after grep, one per element, e.g. ["-inE","drop|launch"]. Each readable Markdown document is one file. Default is case-sensitive basic regex; -E extended, -F fixed. Supports -iwnxvo, -e, -A/-B/-C, -m, -c, -l/-L, -H/-h, -r/-R and --. No paths, -f or shell. Use instead of contains.',
      }),
    ),
    knownAt: clock,
  },
  strict,
);
export type Search = Static<typeof Search>;

const fold = (text: string) => text.toLowerCase();

export function checkedTime(value: string): string;
export function checkedTime(value: string | undefined): string | undefined;
export function checkedTime(value: string | undefined): string | undefined {
  const utc = instantOf(value);
  if (value !== undefined && utc?.slice(0, 19) !== value.slice(0, 19)) {
    throw invalidInput("Give a real UTC date and time.");
  }
  return utc;
}

export function checkedFilters(input: Search): Search {
  const { from, to } = input;
  const since = checkedTime(input.since);
  const until = checkedTime(input.until);
  const knownAt = checkedTime(input.knownAt);
  if (from !== undefined && to !== undefined && to < from) {
    throw invalidInput("The last day precedes the first.");
  }
  if (since !== undefined && until !== undefined && until < since) {
    throw invalidInput("The last recorded time precedes the first.");
  }
  return {
    ...input,
    ...(since !== undefined && { since }),
    ...(until !== undefined && { until }),
    ...(knownAt !== undefined && { knownAt }),
  };
}

/** Keep a whole code point at either boundary of the excerpt. */
export function excerpt(text: string, at = 0): string {
  const start = Math.max(0, at - 64);
  const end = start + 220;
  const part = text.slice(start, end).toWellFormed();
  return (start ? "…" : "") + part + (end < text.length ? "…" : "");
}

function foundIn(doc: ContextDocument, contains: string | undefined): string | undefined {
  if (contains === undefined) {
    return excerpt(doc.text);
  }
  const literal = fold(contains);
  for (const field of [doc.text, doc.title, ...doc.aliases, ...doc.topics]) {
    const at = fold(field).indexOf(literal);
    if (at >= 0) {
      return excerpt(field, at);
    }
  }
  return undefined;
}

const matches = (filter: string | undefined, value: string | undefined) =>
  filter === undefined || (value !== undefined && fold(filter) === fold(value));

function sameSubject(subject: Search["subject"], item: ContextItem): boolean {
  if (subject === undefined) {
    return true;
  }
  return item.subjects.some(
    (ref) =>
      ref.kind === subject.kind &&
      ("id" in subject ? ref.id === subject.id : ref.name === subject.name),
  );
}

export function eligible(q: Search, doc: ContextDocument): boolean {
  const last = doc.type === "event" ? (doc.to ?? doc.from) : doc.to;
  return (
    matches(q.type, doc.type) &&
    matches(q.author, doc.author) &&
    matches(q.source, doc.source) &&
    matches(q.activation, doc.activation) &&
    sameSubject(q.subject, doc) &&
    inWindow(q, doc.from, last, doc.at) &&
    (q.topic === undefined || doc.topics.some((topic) => matches(q.topic, topic)))
  );
}

export function listing(doc: ContextDocument, q: Search): ContextItem | undefined {
  if (!eligible(q, doc)) {
    return undefined;
  }
  const match = foundIn(doc, q.contains);
  return match === undefined ? undefined : listingOf(doc, match);
}

export function listingOf(doc: ContextDocument, match: string): ContextItem {
  const {
    text: _text,
    event: _event,
    note: _note,
    name: _name,
    description: _description,
    summary: _summary,
    ...item
  } = doc;
  return { ...item, excerpt: match };
}

function order(item: ContextItem): string {
  return [item.at ?? "", item.id, item.revision].join(":");
}

/** Deterministic even when two versions have the same clock time. Keep the store's order for
 * one history: Git records seconds, so the published sequence matters there. */
export function pageOf<T extends ContextItem>(
  items: T[],
  q: Search,
  inOrder = false,
): { items: T[]; next?: string } {
  const { after, limit = 20, ...filters } = q;
  const keys = Object.keys(filters).toSorted();
  const scope = JSON.stringify(filters, [...keys, "kind", "id", "name"]);
  const cursor = (entry: T) => hashOf(`${scope}\n${order(entry)}`);
  const rows = inOrder ? items : items.toSorted((a, b) => order(b).localeCompare(order(a), "en"));
  const start = after === undefined ? 0 : rows.findIndex((item) => cursor(item) === after) + 1;
  if (after !== undefined && start === 0) {
    throw invalidInput(
      "This continuation doesn't match the current results. Search again without after.",
    );
  }
  const page = rows.slice(start, start + limit);
  const last = page.at(-1);
  return { items: page, ...(last && start + page.length < rows.length && { next: cursor(last) }) };
}
