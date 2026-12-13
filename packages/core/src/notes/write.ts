import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NoteContext as Context } from "./objects.ts";
import { notes } from "./records.ts";
import { personOf } from "../commands/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { contactsMaskedFor } from "../surface.ts";
import { hasContactMask } from "../privacy/mask.ts";
import type { CheckNote, NoteCheck, NoteDetail, NoteRecord, SaveNote, Revision } from "./schema.ts";
import { allowEdit, noteAccess, noteDetail, unavailable } from "./access.ts";

export function editable(
  ctx: Context,
  db: DatabaseSync,
  id: string,
  version: number | undefined,
): NoteRecord {
  const note = notes.get(db, id);
  if (!note || note.id === ctx.withoutNote) {
    throw unavailable();
  }
  allowEdit(noteAccess(ctx, note.current.home, note.createdBy, note.retained));
  if (version !== note.version) {
    throw new CommandError(
      "conflict",
      "This note changed. Read the current revision and review it again.",
    );
  }
  return note;
}

function checkBody(ctx: Context, { title, body }: SaveNote): void {
  if (contactsMaskedFor(ctx) && hasContactMask(title + body)) {
    throw invalidInput(
      "This text includes hidden contact information. Edit the original in Context.",
    );
  }
}

export function validateNote(ctx: Context, input: SaveNote, prior: NoteRecord | undefined): void {
  const { type, home, confirmMove } = input;
  if (type === "Preference" && home !== "personal") {
    throw invalidInput("Keep preferences in Personal.");
  }
  if (prior !== undefined && prior.current.home !== home && confirmMove !== true) {
    throw invalidInput("Review the new home and audience, then confirm the move.");
  }
  if ((input.id === undefined) !== (input.version === undefined)) {
    throw invalidInput("To edit a note, give its ID and the version you read.");
  }
  checkBody(ctx, input);
  validateHome(ctx, home, prior);
}
function validateHome(ctx: Context, home: string, prior: NoteRecord | undefined): void {
  if (prior?.retained && home !== "standalone") {
    throw invalidInput("This note retains its former restrictions. Keep it in standalone Context.");
  }
  allowEdit(noteAccess(ctx, home, prior?.createdBy ?? personOf(ctx), prior?.retained));
}

export function writeNote(ctx: Context, db: DatabaseSync, input: SaveNote): NoteDetail {
  const { id, version, confirmMove, ...fields } = input;
  const prior = id === undefined ? undefined : editable(ctx, db, id, version);
  validateNote(ctx, input, prior);
  const by = personOf(ctx),
    at = ctx.now().toISOString();
  const current: Revision = {
    ...fields,
    title: fields.title.trim(),
    at,
    approvedBy: by,
    revision: (prior?.current.revision ?? 0) + 1,
    checks: [],
  };
  const record: NoteRecord =
    prior === undefined
      ? {
          id: `note:${randomUUID()}`,
          version: 1,
          createdAt: at,
          createdBy: by,
          current,
          history: [],
        }
      : {
          ...prior,
          version: prior.version + 1,
          current,
          history: [prior.current, ...prior.history],
        };
  notes.put(db, record.id, record);
  return noteDetail(ctx, record);
}

export function checkNote(ctx: Context, input: CheckNote, kind: NoteCheck["kind"]): NoteDetail {
  return changeLibrary(ctx, (db) => {
    const note = editable(ctx, db, input.id, input.version);
    const now = ctx.now(),
      days = input.days ?? note.current.days;
    const fingerprint = note.current.onChange
      ? ctx.objects.get(note.current.home)?.fingerprint
      : undefined;
    const check: NoteCheck = {
      ...(fingerprint === undefined ? {} : { fingerprint }),
      kind,
      evidence: input.evidence.trim(),
      by: personOf(ctx),
      at: now.toISOString(),
      ...(kind === "Verified"
        ? { expiresAt: new Date(now.getTime() + days * 86400000).toISOString() }
        : {}),
    };
    const current = { ...note.current, days, checks: [...note.current.checks, check] };
    const record = { ...note, current, version: note.version + 1 };
    notes.put(db, note.id, record);
    return noteDetail(ctx, record);
  });
}
