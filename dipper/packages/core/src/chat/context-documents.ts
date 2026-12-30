// One readable index for authored context. These are replies, not author-supplied fields:
// only Dipper decides identity, provenance and whether the entry can be used automatically.
import Type, { type Static } from "typebox";
import { Event } from "../events/event.ts";
import { NoteView } from "../notes/schema.ts";
import { SubjectKind } from "../repo/subject.ts";
import { strict } from "../strict.ts";
import { DeliveryFields } from "../schema/document.ts";

export const ContextKind = Type.Enum(["note", "event", "term", "instruction", "preference"]);
export type ContextKind = Static<typeof ContextKind>;
export const Activation = Type.Enum(["always", "automatic", "on_demand"]);
const text = Type.String();
const optional = Type.Optional(text);
const subject = Type.Object({ kind: SubjectKind, id: text, name: optional }, strict);
export const ContextItem = Type.Object(
  {
    id: text,
    revision: text,
    termRevision: Type.Optional(
      Type.String({
        description:
          "The term file revision for term.publish and term.remove. The document revision identifies a point in Git history.",
      }),
    ),
    type: ContextKind,
    title: text,
    excerpt: text,
    topics: Type.Array(text),
    aliases: Type.Array(text),
    subjects: Type.Array(subject),
    source: text,
    activation: Activation,
    audience: DeliveryFields.audience,
    alwaysFor: DeliveryFields.alwaysFor,
    author: optional,
    at: optional,
    from: optional,
    to: optional,
    state: Type.Enum(["published", "replaced", "withdrawn", "draft"]),
    corrected: Type.Optional(Type.Literal(true)),
    corrects: optional,
    correctsRevision: optional,
    supersededBy: optional,
    supersededByRevision: optional,
  },
  strict,
);
export type ContextItem = Static<typeof ContextItem>;

export const ContextDocument = Type.Object(
  {
    ...ContextItem.properties,
    text,
    note: Type.Optional(NoteView),
    event: Type.Optional(Event),
    name: optional,
    description: optional,
    summary: optional,
  },
  strict,
);
export type ContextDocument = Static<typeof ContextDocument>;

const paging = {
  next: Type.Optional(
    Type.String({ description: "Pass as after with the same filters for the next page." }),
  ),
  unavailable: Type.Array(Type.String(), {
    description:
      "Some sources couldn't be read. Missing results do not tell you what they contain.",
  }),
};
export const ContextPage = Type.Object({ items: Type.Array(ContextItem), ...paging }, strict);
export type ContextPage = Static<typeof ContextPage>;

export const ContextAlways = Type.Object(
  {
    items: Type.Array(ContextItem),
    markdown: Type.Optional(Type.String()),
    estimatedTokens: Type.Integer({
      minimum: 0,
      description: "Approximate tokens per conversation, based on the visible text.",
    }),
    unavailable: paging.unavailable,
  },
  strict,
);
export type ContextAlways = Static<typeof ContextAlways>;

export const ContextChange = Type.Object(
  {
    ...ContextItem.properties,
    action: Type.Enum(["added", "updated", "corrected", "withdrawn", "replaced"]),
    previous: optional,
    changes: Type.Array(Type.Object({ field: text, before: text, after: text }, strict)),
  },
  strict,
);
export type ContextChange = Static<typeof ContextChange>;
export const ContextChanges = Type.Object({ items: Type.Array(ContextChange), ...paging }, strict);
export type ContextChanges = Static<typeof ContextChanges>;

function evidenceWords(note: NoteView | undefined): string {
  if (!note?.evidence) {
    return "";
  }
  return note.evidence
    .map((link, index) => {
      const target = note.evidenceLabels?.[index] ?? link.id;
      const revision = "revision" in link ? ` (${link.revision})` : "";
      return `${link.relation} ${target}${revision}`;
    })
    .join("\n");
}

function eventFields(event: Event | undefined) {
  return {
    marker: event?.type ?? "",
    link: event?.link ?? "",
    scope: event?.scope === undefined ? "" : JSON.stringify(event.scope),
  };
}

/** Compare only fields the reader got. Permissions and who wrote the revision are not authored text. */
function partsOf(document: ContextDocument): Readonly<Record<string, string>> {
  const { title, from, to, aliases, topics, description, subjects } = document;
  return {
    title,
    from: from ?? "",
    to: to ?? "",
    topics: topics.join(", "),
    aliases: aliases.join(", "),
    activation: document.activation,
    audience: document.audience ? JSON.stringify(document.audience) : "",
    alwaysFor: document.alwaysFor ? JSON.stringify(document.alwaysFor) : "",
    subjects: subjects.map((item) => `${item.kind} ${item.name ?? item.id}`).join(", "),
    description: description ?? "",
    summary: document.summary ?? "",
    ...eventFields(document.event),
    evidence: evidenceWords(document.note),
    text: document.text,
  };
}

/** Kept here so opening two versions shows exactly the comparison in the feed. */
export function changesBetween(
  before: ContextDocument,
  after: ContextDocument,
): ContextChange["changes"] {
  const was = partsOf(before);
  return Object.entries(partsOf(after)).flatMap(([field, value]) => {
    const old = was[field] ?? "";
    return old === value ? [] : [{ field, before: old, after: value }];
  });
}
