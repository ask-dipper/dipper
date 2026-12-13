// Access is derived for this command. A note's identifier is never a grant.
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import type { NoteRecord, NoteView, NoteDetail, Revision } from "./schema.ts";
import { records } from "../library/db.ts";
import { NoteRecord as RecordSchema } from "./schema.ts";

export const notes = records("notes", RecordSchema);

export interface NoteAccess {
  homeTitle: string;
  audience: string;
  canEdit: boolean;
}

export function mayShare(ctx: Context): boolean {
  return ctx.person.admin || ctx.person.role === "developer";
}

export function noteAccess(ctx: Context, home: string, creator: string): NoteAccess | undefined {
  if (home === "personal") {
    return personOf(ctx) === creator
      ? { homeTitle: "Personal", audience: "Only you", canEdit: true }
      : undefined;
  }
  if (home === "standalone") {
    return { homeTitle: "Standalone", audience: "Workspace", canEdit: mayShare(ctx) };
  }
  return undefined;
}

export function unavailable(): CommandError {
  return new CommandError("not_found", "This note is unavailable.");
}

export function allowEdit(access: NoteAccess | undefined): void {
  if (access === undefined) {
    throw unavailable();
  }
  if (!access.canEdit) {
    throw new CommandError(
      "forbidden",
      "You can read this note but can’t change it. Choose Personal for a private note.",
    );
  }
}

function statusOf(revision: Revision, now: Date): NoteView["status"] {
  const check = revision.checks.at(-1);
  if (check === undefined) {
    return "Unverified";
  }
  if (check.kind === "Disputed") {
    return "Disputed";
  }
  return check.expiresAt !== undefined && Date.parse(check.expiresAt) > now.getTime()
    ? "Verified"
    : "Stale";
}

export function view(ctx: Context, note: NoteRecord): NoteView | undefined {
  const { id, version, current, createdBy, createdAt } = note;
  const rights = noteAccess(ctx, current.home, createdBy);
  if (!rights) {
    return undefined;
  }
  return {
    id,
    version,
    ...current,
    createdBy,
    createdAt,
    ...rights,
    status: statusOf(current, ctx.now()),
  };
}

export function noteDetail(ctx: Context, note: NoteRecord | undefined): NoteDetail {
  const shown = note === undefined ? undefined : view(ctx, note);
  if (!shown || !note) {
    throw unavailable();
  }
  const history = note.history.filter(
    (revision) => noteAccess(ctx, revision.home, note.createdBy) !== undefined,
  );
  return { ...shown, history };
}

export function visibleNotes(ctx: Context): NoteView[] {
  return notes
    .list(ctx)
    .flatMap((note) => view(ctx, note) ?? [])
    .toSorted((a, b) => b.at.localeCompare(a.at));
}
