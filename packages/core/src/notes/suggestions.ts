import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { personOf } from "../commands/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { NoteContext } from "./objects.ts";
import { notes, pending } from "./records.ts";
import { noteAccess } from "./access.ts";
import { editable, validateNote, writeNote } from "./write.ts";
import type { NoteDetail, NoteInput, NoteRecord } from "./schema.ts";
import type { Pending, Proposal, Suggestion, Approval } from "./suggestion-schema.ts";

function unavailable(): CommandError {
  return new CommandError("not_found", "This suggestion is no longer available.");
}
function wording({ title, home, body, inclusion, type, days, onChange }: NoteInput): NoteInput {
  return { title, home, body, inclusion, type, days, onChange };
}
function matchesTarget(ctx: NoteContext, row: Pending, note: NoteRecord | undefined): boolean {
  return (
    row.target === undefined ||
    (note !== undefined && note.id !== ctx.withoutNote && note.current.home === row.proposed.home)
  );
}
/** Even a proposal for a shared home stays private until a person approves its wording. */
function review(
  ctx: NoteContext,
  row: Pending,
  note: NoteRecord | undefined,
): Suggestion | undefined {
  const { owner, ...proposal } = row;
  if (owner !== personOf(ctx)) {
    return undefined;
  }
  const home = row.proposed.home;
  if (!matchesTarget(ctx, row, note)) {
    return undefined;
  }
  const access = noteAccess(ctx, home, note ? note.createdBy : owner, note?.retained);
  if (access?.canEdit !== true) {
    return undefined;
  }
  return {
    ...proposal,
    audience: access.audience,
    homeTitle: access.homeTitle,
    ...(note ? { current: wording(note.current) } : {}),
    conflict: note?.version !== row.target?.version,
  };
}

export function suggestionsFor(ctx: NoteContext): Suggestion[] {
  const byId = new Map(notes.list(ctx).map((n) => [n.id, n]));
  return pending
    .list(ctx)
    .flatMap((row) => review(ctx, row, row.target ? byId.get(row.target.id) : undefined) ?? [])
    .sort((a, b) => b.at.localeCompare(a.at));
}
export function suggestionFor(ctx: NoteContext, id: string): Suggestion {
  const row = pending.find(ctx, id);
  const item = row && review(ctx, row, row.target ? notes.find(ctx, row.target.id) : undefined);
  if (!item) {
    throw unavailable();
  }
  return item;
}

export function propose(ctx: NoteContext, db: DatabaseSync, input: Proposal): Suggestion {
  const { proposed, target } = input;
  const note = target && editable(ctx, db, target.id, target.version);
  validateNote(ctx, { ...proposed, ...target }, note);
  const row: Pending = {
    ...input,
    id: `suggestion:${randomUUID()}`,
    owner: personOf(ctx),
    at: ctx.now().toISOString(),
  };
  const result = review(ctx, row, note);
  if (!result) {
    throw unavailable();
  }
  pending.put(db, row.id, row);
  return result;
}
export function approve(
  ctx: NoteContext,
  db: DatabaseSync,
  { id, wording: final, audience }: Approval,
): NoteDetail {
  const row = pending.get(db, id);
  if (!row || row.owner !== personOf(ctx)) {
    throw unavailable();
  }
  const { target } = row;
  const note = target && editable(ctx, db, target.id, target.version);
  const item = review(ctx, row, note);
  if (!item) {
    throw unavailable();
  }
  if (audience !== item.audience) {
    throw new CommandError("conflict", "The audience changed. Review who will see this note.");
  }
  if (final.home !== row.proposed.home) {
    throw invalidInput("To change the home, start a new proposal.");
  }
  const result = writeNote(ctx, db, { ...final, ...target });
  pending.remove(db, id);
  return result;
}
export function dismiss(ctx: NoteContext, db: DatabaseSync, id: string): void {
  if (pending.get(db, id)?.owner !== personOf(ctx)) {
    throw unavailable();
  }
  pending.remove(db, id);
}
