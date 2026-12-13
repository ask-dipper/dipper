import type { DatabaseSync } from "node:sqlite";
import { personOf } from "../access/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { noteDetail, visibleNotes } from "./access.ts";
import type { NoteContext } from "./objects.ts";
import type { NoteDetail, NoteView } from "./schema.ts";
import type { Suggestion } from "./suggestion-schema.ts";
import { suggestionsFor } from "./suggestions.ts";
import { broken, notes } from "./records.ts";
import { fieldOf, type HealthEntry, type Acknowledge } from "./health-schema.ts";
import { checkNote, editable } from "./write.ts";

function noteReason(note: NoteView, now: number): string {
  switch (note.status) {
    case "Stale": {
      const check = note.checks.at(-1);
      return check?.expiresAt !== undefined && Date.parse(check.expiresAt) <= now
        ? "Verification expired. Check the evidence again."
        : "The home changed after verification. Recheck this version.";
    }
    case "Disputed":
      return "Contrary evidence needs a person’s decision.";
    case "Unverified":
      return "Nobody has checked this wording yet.";
    case "Verified":
      return "";
  }
}
function reviewNote(note: NoteView, now: number): HealthEntry[] {
  const { id, title, homeTitle, type, canEdit, status, reviewReason } = note;
  const issues: HealthEntry["issues"] = [];
  if (reviewReason !== undefined) {
    issues.push("Preserved");
  }
  if (status !== "Verified") {
    issues.push(status);
  }
  const reason = [reviewReason, noteReason(note, now)].join(" ").trim();
  return issues.length === 0 ? [] : [{ id, title, homeTitle, type, canEdit, issues, reason, note }];
}
function reviewProposal(suggestion: Suggestion): HealthEntry {
  const { id, proposed, homeTitle, reason } = suggestion;
  return {
    id,
    title: proposed.title,
    type: proposed.type,
    homeTitle,
    reason,
    canEdit: true,
    issues: ["Suggested"],
    suggestion,
  };
}
function brokenFor(ctx: NoteContext, visible: NoteView[]): HealthEntry[] {
  const byId = new Map(visible.map((n) => [n.id, n]));
  const result: HealthEntry[] = [];
  for (const { id, owner, from } of broken.list(ctx)) {
    if (owner !== personOf(ctx)) {
      continue;
    }
    const note = byId.get(from);
    const parent = note ?? ctx.objects.get(from)?.object;
    if (parent?.canEdit !== true) {
      continue;
    }
    result.push({
      id,
      from,
      canEdit: true,
      title: parent.title,
      homeTitle: note?.homeTitle ?? "References",
      ...(note ? { type: note.type } : {}),
      issues: ["Broken link"],
      reason:
        "An item you linked here was removed. Check the remaining references or add a replacement.",
    });
  }
  return result;
}
export function health(ctx: NoteContext): HealthEntry[] {
  const visible = visibleNotes(ctx);
  const now = ctx.now().getTime();
  return [
    ...visible.flatMap((note) => reviewNote(note, now)),
    ...suggestionsFor(ctx).map(reviewProposal),
    ...brokenFor(ctx, visible),
  ];
}

function clearLink(ctx: NoteContext, db: DatabaseSync, id: string): void {
  const row = broken.get(db, id);
  if (!row || row.owner !== personOf(ctx)) {
    throw new CommandError("not_found", "This review is unavailable.");
  }
  const from = notes.get(db, row.from);
  if (from) {
    editable(ctx, db, from.id, from.version);
  } else if (ctx.objects.get(row.from)?.object.canEdit !== true) {
    throw new CommandError("not_found", "This review is unavailable.");
  }
  broken.remove(db, id);
}

export function markReviewed(ctx: NoteContext, input: Acknowledge): void {
  changeLibrary(ctx, (db) => {
    if ("brokenId" in input) {
      clearLink(ctx, db, input.brokenId);
      return;
    }
    const { reviewReason, ...row } = editable(ctx, db, input.id, input.version);
    if (reviewReason === undefined) {
      throw invalidInput("Only a preserved note needs this review.");
    }
    // Acknowledgement affects neither deadlines nor who can read the preserved note.
    notes.put(db, row.id, { ...row, version: row.version + 1 });
  });
}

export function checkField(ctx: NoteContext, target: { id: string; version: number }): NoteDetail {
  const note = noteDetail(ctx, notes.find(ctx, target.id));
  const ref = fieldOf(note);
  const fields = ctx.objects.get(note.home)?.fields;
  if (!ref || !fields) {
    throw invalidInput(
      "Only an exact connector field reference can be checked automatically. Confirm other claims with a person.",
    );
  }
  if (note.status === "Disputed") {
    throw invalidInput("Only a person can resolve a dispute. Review the contrary evidence.");
  }
  const match = fields.some(
    (f) => f.source === ref.source && f.table === ref.table && f.column === ref.column,
  );
  const evidence = match
    ? "The installed Pipelines contract lists this column and the source is enabled. This checks the declaration only, not whether rows arrived."
    : "The source is off or the installed Pipelines contract no longer lists this field.";
  return checkNote(ctx, { ...target, evidence }, match ? "Verified" : "Disputed");
}
