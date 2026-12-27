// What a note is (concept/business-context.md#notes). A note is an attributed account of one or
// more subjects. Its text is data for a reader or a model, never an instruction. Browser code may
// import this, so it reaches no Node module.
import Type, { type Static } from "typebox";
import { Day } from "../dates/calendar.ts";
import { SubjectId, SubjectKind, SubjectRef } from "../repo/subject.ts";
import { strict } from "../strict.ts";

/** A random ID, so a gap never tells a reader that a hidden draft exists. */
export const NoteId = Type.String({ ...SubjectId, description: "The note's ID." });
export const RevisionId = Type.String({
  ...SubjectId,
  description: "The ID of one exact version of the note's text.",
});

const Instant = Type.String({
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

/** One version of a note, as this reader may see it now. */
export const NoteView = Type.Object(
  {
    id: NoteId,
    revision: RevisionId,
    state: Type.Enum(["draft", "published", "replaced"], {
      description:
        "This version's state: a draft only its author reads, published, or replaced by a later version.",
    }),
    text: Type.String(),
    subjects: Type.Array(
      Type.Object({ kind: SubjectKind, id: SubjectId, name: Type.String() }, strict),
    ),
    author: Type.String({ description: "The email of who wrote this version, at the time." }),
    recordedAt: Type.String({ description: "When this version was written." }),
    effective: Type.Optional(Effective),
    publishedAt: Type.Optional(Type.String()),
  },
  strict,
);
export type NoteView = Static<typeof NoteView>;

/** What asks for notes. Whatever it matches, the reader gets only those they may read. */
export const NotesQuery = Type.Object(
  {
    subjects: Type.Optional(
      Type.Array(SubjectRef, {
        minItems: 1,
        maxItems: 50,
        description: "Only notes about any of these.",
      }),
    ),
    at: Type.Optional(
      Type.String({
        ...Day,
        description:
          "Only notes about this day in the workspace's time zone, and those that name no days.",
      }),
    ),
    knownAt: Type.Optional(
      Type.String({
        ...Instant,
        description: "Notes as they were recorded by this UTC time, read with today's access.",
      }),
    ),
  },
  strict,
);
export type NotesQuery = Static<typeof NotesQuery>;
