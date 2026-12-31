// Where notes are kept. Revisions and publications are only ever added, so what was recorded by a
// time can be read back. Every read and save names the workspace, from access.yaml and never from
// a caller's input, so two workspaces that ever share a database can't reach each other's notes.
import Type, { type Static } from "typebox";
import { SubjectId, type SubjectRef } from "../repo/subject.ts";
import {
  Audience,
  DeliveryFields,
  DocumentFields,
  type DocumentWindow,
  Title,
} from "../schema/document.ts";
import { strict } from "../strict.ts";
import { Effective, Evidence, ExactVersion } from "./schema.ts";

/** Who did it: the stable ID decides access, the email is the one they had then. */
const By = { person: SubjectId, email: Type.String(), at: Type.String() };

/** What the author wrote. Only a version from before notes had titles, or an erased one, has none. */
const NoteBody = Type.Object(
  {
    ...DocumentFields,
    title: Type.Optional(Title),
    ...DeliveryFields,
    text: Type.String(),
    effective: Type.Optional(Effective),
  },
  strict,
);
export type NoteBody = Static<typeof NoteBody>;
export type TitledBody = NoteBody & { readonly title: string };

export const NoteRevision = Type.Object(
  {
    id: SubjectId,
    ...By,
    /** The published revision this one was written to replace. Null when there was none. */
    base: Type.Union([SubjectId, Type.Null()]),
    evidence: Type.Optional(Evidence),
    body: NoteBody,
  },
  strict,
);
export type NoteRevision = Static<typeof NoteRevision>;

/** Something done to one exact revision. */
export const NoteAction = Type.Object(
  {
    what: Type.Enum(["published"]),
    ...By,
    revision: SubjectId,
    /** The audit log's operation that did it. Null for what was recorded before notes kept it. */
    operation: Type.Union([Type.String(), Type.Null()]),
  },
  strict,
);
export type NoteAction = Static<typeof NoteAction>;

/** That another note replaced this one, for good. Neither note's own record says it. */
export const Supersession = Type.Object(
  {
    /** The version that was replaced, which was the published one. */
    revision: SubjectId,
    by: ExactVersion,
    ...By,
    operation: Type.String(),
  },
  strict,
);
export type Supersession = Static<typeof Supersession>;

/** That a note was withdrawn from current answers, keeping its permitted history. */
export const Withdrawal = Type.Object(
  {
    /** The version that was published when the note was withdrawn. */
    revision: SubjectId,
    ...By,
    /** Null when withdrawn during an audit outage. */
    operation: Type.Union([Type.String(), Type.Null()]),
  },
  strict,
);
export type Withdrawal = Static<typeof Withdrawal>;

/** That an admin erased this note's text from every revision, leaving a content-free record. */
export const Erasure = Type.Object(
  {
    ...By,
    operation: Type.String(),
    /** Who the note was for when it was erased, since nothing else is left to say it. */
    audience: Type.Optional(Audience),
  },
  strict,
);
export type Erasure = Static<typeof Erasure>;

/** A note's subjects never change, so removing one can't widen who reads it. */
export interface NoteRecord {
  readonly corrects?: ExactVersion;
  readonly id: string;
  readonly subjects: readonly SubjectRef[];
  /** Counts the saves, so a decision made on an older reading is refused. Never shown. */
  readonly version: number;
  readonly revisions: readonly NoteRevision[];
  readonly actions: readonly NoteAction[];
  readonly superseded?: Supersession;
  readonly withdrawn?: Withdrawal;
  readonly erased?: Erasure;
}

/** A version to save, which always has a title. */
export type NewRevision = Omit<NoteRevision, "at" | "body"> & { readonly body: TitledBody };

/** One save: a new note where `version` is 0, or an addition to the note at that version. */
export interface NoteSave {
  readonly note: Pick<NoteRecord, "id" | "subjects" | "version" | "corrects">;
  /** Recheck under lock that the original publication shown at approval is still current. */
  readonly originalLive?: string;
  readonly revision?: NewRevision;
  readonly action?: Omit<NoteAction, "at" | "operation"> & { readonly operation: string };
}

/** One note replaced by another, each at the version it was read at. */
export interface SupersessionSave extends Pick<Supersession, "person" | "email" | "operation"> {
  readonly original: ExactVersion & { readonly version: number };
  readonly replacement: ExactVersion & { readonly version: number };
}

/** One note withdrawn at the version it was read at. */
export interface WithdrawalSave extends Pick<Withdrawal, "person" | "email" | "operation"> {
  readonly note: ExactVersion & { readonly version: number };
}

/** Admin erasure of a note's text across all revisions. */
export interface ErasureSave extends Pick<Erasure, "person" | "email" | "operation"> {
  readonly id: string;
}

/** Notes that meet every condition given. */
export interface NoteFilter {
  /** A publication met these bounds. Read the whole record to decide which version is current. */
  readonly published?: DocumentWindow;
  /** Reverse lookup: published corrections only, with only the versions that were published. */
  readonly correcting?: readonly string[];
  readonly ids?: readonly string[] | undefined;
  /** Describes any of these. */
  readonly subjects?: readonly SubjectRef[] | undefined;
}

export interface NoteStore {
  /** The caller checks who may read each one. */
  readonly find: (workspace: string, filter: NoteFilter) => Promise<NoteRecord[]>;
  /**
   * All of it in one transaction. False when the note changed since it was read. The store says
   * when, strictly after everything the note already records, so `knownAt` follows the order of
   * saves whatever each host's clock says.
   */
  readonly save: (workspace: string, save: NoteSave) => Promise<boolean>;
  /**
   * Counts as a save of both notes, so it is false when either changed since it was read. That alone
   * keeps two people from replacing one note twice, or two notes from replacing each other.
   */
  readonly supersede: (workspace: string, save: SupersessionSave) => Promise<boolean>;
  /** Counts as a save of the note, so it is false when the note changed since it was read. */
  readonly withdraw: (workspace: string, save: WithdrawalSave) => Promise<boolean>;
  /** Redacts every revision's text, days and evidence in place. No-op when absent or already erased. */
  readonly erase: (workspace: string, save: ErasureSave) => Promise<void>;
}
