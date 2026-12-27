// What a note is (concept/business-context.md#notes). A note is a permanent, attributed account of
// one or more subjects. Its text is data for a reader or a model, never an instruction. Browser code
// may import this, so it reaches no Node module.
import Type, { type Static } from "typebox";
import { SubjectId, SubjectKind, SubjectRef } from "../repo/subject.ts";
import { strict } from "../strict.ts";

/** A random ID, so a gap never tells a reader that a hidden draft exists. */
export const NoteId = Type.String({ ...SubjectId, description: "The note's ID." });
export const RevisionId = Type.String({
  ...SubjectId,
  description: "The ID of one exact version of the note's text.",
});

export const Day = Type.String({
  pattern: "^\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])$",
  description: "A day in the workspace's time zone, such as 2026-03-03.",
});
export const Instant = Type.String({
  pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$",
  description: "A UTC time, such as 2026-06-30T16:00:00Z.",
});

export const Effective = Type.Object(
  { from: Type.Optional(Day), to: Type.Optional(Day) },
  {
    ...strict,
    minProperties: 1,
    description:
      "The days the note is about, both included. Without one side, it is open on that side. Leave it out where the days aren't known.",
  },
);
export type Effective = Static<typeof Effective>;

const Relation = Type.Enum(["supports", "contradicts", "corrects"]);
export const NoteTarget = Type.Object({ note: NoteId, revision: RevisionId }, strict);
export type NoteTarget = Static<typeof NoteTarget>;

/** A reference only. The evidence stays with its owner, which checks access on every read. */
export const NoteLink = Type.Union([
  Type.Object({ relation: Relation, ...NoteTarget.properties }, strict),
  Type.Object({ relation: Type.Enum(["supports", "contradicts"]), subject: SubjectRef }, strict),
]);
export type NoteLink = Static<typeof NoteLink>;

/** The repo file and commit a migrated note came from. */
export const ImportedFrom = Type.Object(
  {
    file: Type.String({ minLength: 1, maxLength: 200 }),
    commit: Type.String({ pattern: "^[0-9a-f]{40}$" }),
  },
  strict,
);
export type ImportedFrom = Static<typeof ImportedFrom>;

const Named = Type.Object({ kind: SubjectKind, id: SubjectId, name: Type.String() }, strict);

/** One version of a note as this reader may see it now. Whatever they may not see is left out. */
export const NoteView = Type.Object(
  {
    id: NoteId,
    revision: RevisionId,
    foundational: Type.Boolean({ description: "Whether it is part of the company brief." }),
    state: Type.Enum(["draft", "proposed", "published", "replaced", "withdrawn", "erased"], {
      description:
        "This version's state: draft, proposed for the company brief, published, replaced by a later version, withdrawn, or erased.",
    }),
    text: Type.Union([Type.String(), Type.Null()], { description: "Null once it is erased." }),
    subjects: Type.Array(Named),
    groups: Type.Optional(
      Type.Array(Named, { description: "The reader's groups the note is limited to." }),
    ),
    author: Type.String({ description: "The email of who wrote this version, at the time." }),
    recordedAt: Type.String(),
    effective: Type.Optional(Effective),
    publishedBy: Type.Optional(Type.String()),
    publishedAt: Type.Optional(Type.String()),
    links: Type.Array(NoteLink),
    linkedFrom: Type.Array(Type.Object({ relation: Relation, ...NoteTarget.properties }, strict), {
      description: "Published notes that support, contradict or correct this version.",
    }),
    supersededBy: Type.Optional(NoteTarget),
    importedFrom: Type.Optional(ImportedFrom),
  },
  strict,
);
export type NoteView = Static<typeof NoteView>;

/** What readNotes answers with. */
export const NotesRead = Type.Object(
  {
    notes: Type.Array(NoteView),
    unavailable: Type.Array(Type.String(), {
      description: "What the history can't answer, in plain sentences.",
    }),
  },
  strict,
);
export type NotesRead = Static<typeof NotesRead>;

/** What readNotes takes. */
export const NotesQuery = Type.Object(
  {
    subjects: Type.Optional(
      Type.Array(SubjectRef, {
        minItems: 1,
        maxItems: 50,
        description: "Notes that describe any of these. Leave out for every note.",
      }),
    ),
    foundational: Type.Optional(
      Type.Boolean({ description: "Only the company brief's notes, or only the others." }),
    ),
    at: Type.Optional(
      Type.String({ ...Day, description: "Only notes about this day, or that name no days." }),
    ),
    knownAt: Type.Optional(
      Type.String({
        ...Instant,
        description: "What was recorded by this time. Who may read it is always today's access.",
      }),
    ),
  },
  strict,
);
export type NotesQuery = Static<typeof NotesQuery>;
