// What a note's record says, as of now or of an earlier time. Nothing here decides who may read it.
import type { Audience } from "../schema/document.ts";
import type { NoteView } from "./schema.ts";
import type { NoteAction, NoteRecord, NoteRevision } from "./store.ts";

/** The note as it was recorded by the time, or as it is now without one. */
export function knownBy(note: NoteRecord, at: string | undefined): NoteRecord {
  if (at === undefined) {
    return note;
  }
  const { superseded, withdrawn, ...rest } = note;
  return {
    ...rest,
    revisions: note.revisions.filter((revision) => revision.at <= at),
    actions: note.actions.filter((action) => action.at <= at),
    ...(superseded && superseded.at <= at && { superseded }),
    ...(withdrawn && withdrawn.at <= at && { withdrawn }),
  };
}

export const publicationOf = (note: NoteRecord, revision: string): NoteAction | undefined =>
  note.actions.findLast((action) => action.revision === revision);

/** The last version that was published, even if the note was later withdrawn. */
export const lastPublished = (note: NoteRecord): string | undefined =>
  note.actions.at(-1)?.revision;

/**
 * Who may open the note at all, beyond access to its subjects: whom its last publication is for.
 * Pass the whole record, never one cut to an earlier time, or old access would come back.
 */
export function audienceOf(note: NoteRecord): Audience | undefined {
  if (note.erased !== undefined) {
    return note.erased.audience;
  }
  const last = lastPublished(note);
  return note.revisions.find(({ id }) => id === last)?.body.audience;
}

/** The version everyone who may open the note reads now. Undefined once withdrawn or erased. */
export const liveRevision = (note: NoteRecord): string | undefined =>
  note.withdrawn === undefined && note.erased === undefined ? lastPublished(note) : undefined;

export function stateOf(note: NoteRecord, revision: NoteRevision): NoteView["state"] {
  if (note.erased !== undefined) {
    return "erased";
  }
  if (publicationOf(note, revision.id) === undefined) {
    return "draft";
  }
  if (note.withdrawn?.revision === revision.id) {
    return "withdrawn";
  }
  return liveRevision(note) === revision.id ? "published" : "replaced";
}
