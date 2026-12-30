// What a note is (concept/business-context.md#notes). A note is an attributed account of one or
// more subjects. Its text is data for a reader or a model, never an instruction. Browser code may
// import this, so it reaches no Node module.
import Type, { type Static } from "typebox";
import { Day } from "../dates/calendar.ts";
import { SubjectId, SubjectKind, SubjectRef } from "../repo/subject.ts";
import { DeliveryFields, DocumentFields } from "../schema/document.ts";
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

const Citation = { relation: Type.Enum(["supports", "contradicts"]), id: SubjectId };
const SubjectLink = Type.Object(
  { ...Citation, kind: Type.Exclude(SubjectKind, Type.Literal("analysis")) },
  strict,
);
const NoteLink = Type.Object(
  { ...Citation, kind: Type.Literal("note"), revision: RevisionId },
  strict,
);
const AnalysisLink = Type.Object(
  {
    ...Citation,
    kind: Type.Literal("analysis"),
    revision: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  },
  strict,
);
/** An entry of the action log, which never changes, so its ID alone is exact. */
const ActionLink = Type.Object(
  {
    relation: Citation.relation,
    kind: Type.Literal("action"),
    id: Type.String({ minLength: 1, maxLength: 200 }),
  },
  strict,
);
export const EvidenceLink = Type.Union([SubjectLink, NoteLink, AnalysisLink, ActionLink]);
export type EvidenceLink = Static<typeof EvidenceLink>;
export const Evidence = Type.Array(EvidenceLink, {
  maxItems: 20,
});
const VisibleEvidence = Type.Array(
  Type.Union([
    SubjectLink,
    NoteLink,
    ActionLink,
    Type.Object(
      {
        ...AnalysisLink.properties,
        changed: Type.Optional(
          Type.Literal(true, { description: "The notebook has changed since the cited revision." }),
        ),
      },
      strict,
    ),
  ]),
);

export const EvidenceInput = Type.Array(VisibleEvidence.items, {
  maxItems: 20,
  description:
    "What supports or contradicts this version. Use subject.resolve IDs (and the revision for a notebook), a published note's ID and revision, or an action: a run's ID that starts r_, a change's ID from connection.changes, or an operation from usage.audit. On revision, omit to keep links you can still open, or give [] to clear them. A returned changed flag is ignored.",
});

export const ExactVersion = Type.Object({ id: NoteId, revision: RevisionId }, strict);
export type ExactVersion = Static<typeof ExactVersion>;
const Attribution = {
  ...ExactVersion.properties,
  title: Type.String({ description: "The note's title." }),
  author: Type.String(),
  publishedAt: Type.String(),
};

/** One version of a note, as this reader may see it now. */
export const NoteView = Type.Object(
  {
    id: NoteId,
    revision: RevisionId,
    corrects: Type.Optional(
      Type.Object(
        {
          ...Attribution,
          newer: Type.Optional(Type.Literal(true)),
          excerpt: Type.Optional(Type.String()),
        },
        strict,
      ),
    ),
    moreCorrections: Type.Optional(
      Type.Literal(true, {
        description: "More corrections you can read are available in note.list.",
      }),
    ),
    correctedBy: Type.Optional(
      Type.Array(Type.Object(Attribution, strict), {
        maxItems: 20,
        description: "The latest published corrections of this exact version, newest first.",
      }),
    ),
    supersededBy: Type.Optional(
      Type.Object(
        {
          ...ExactVersion.properties,
          title: Attribution.title,
          markedBy: Type.String(),
          markedAt: Type.String(),
        },
        {
          ...strict,
          description:
            "Another note took this one's place. Read that note with note.get for what holds now.",
        },
      ),
    ),
    withdrawn: Type.Optional(
      Type.Object(
        { by: Type.String(), at: Type.String() },
        {
          ...strict,
          description:
            "This note was withdrawn from current answers. Its permitted history stays readable.",
        },
      ),
    ),
    erased: Type.Optional(
      Type.Object(
        { by: Type.String(), at: Type.String() },
        {
          ...strict,
          description:
            "An admin erased this note's text from every version and derived work copy, leaving this content-free record.",
        },
      ),
    ),
    state: Type.Enum(["draft", "published", "replaced", "withdrawn", "erased"], {
      description:
        "This version's state: a draft only its author reads, published, replaced by a later version, withdrawn, or erased.",
    }),
    title: Type.String({ description: "What the note is called." }),
    titleDerived: Type.Optional(
      Type.Literal(true, {
        description:
          "This version is from before notes had titles, so its first line stands in for one. Its author gives it a title with note.revise.",
      }),
    ),
    topics: DocumentFields.topics,
    aliases: DocumentFields.aliases,
    ...DeliveryFields,
    text: Type.String(),
    subjects: Type.Array(
      Type.Object({ kind: SubjectKind, id: SubjectId, name: Type.String() }, strict),
    ),
    author: Type.String({ description: "The email of who wrote this version, at the time." }),
    recordedAt: Type.String({ description: "When this version was written." }),
    effective: Type.Optional(Effective),
    evidence: Type.Optional(VisibleEvidence),
    evidenceLabels: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "Current labels for visible evidence, in the same order. Never stored with the note.",
      }),
    ),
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
