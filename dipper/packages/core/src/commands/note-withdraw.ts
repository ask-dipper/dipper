// note.withdraw: removes a published note from current answers while preserving its permitted
// history (concept/business-context.md#notes).
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { liveRevision } from "../notes/history.ts";
import { ExactVersion, NoteView } from "../notes/schema.ts";
import type { NoteRecord } from "../notes/store.ts";
import { openDesk, openNote, versionOf, viewOf } from "./note-access.ts";
import { adminsOnly } from "./note-delivery.ts";
import { outdated } from "./note-supersession.ts";

function checkWithdrawable(note: NoteRecord, revision: string): void {
  if (note.erased !== undefined) {
    throw new CommandError("conflict", "This note was erased.");
  }
  if (note.withdrawn !== undefined) {
    throw outdated();
  }
  const live = liveRevision(note);
  if (live === undefined) {
    throw new CommandError(
      "conflict",
      "Publish the note first. Only published notes can be withdrawn.",
    );
  }
  if (live !== revision) {
    throw outdated();
  }
}

export const noteWithdraw = defineCommand({
  name: "note.withdraw",
  description:
    "Withdraws a published note from current answers and note lists while keeping its permitted history. Its author or an admin can, if they can read it, and only an admin for a note that is always included. Neither its words nor its history are deleted, no new version can be published, and it can't be undone.",
  guidance:
    "Use it when a note should no longer appear in current answers, such as when it was published in error or is no longer relevant. To replace it with a newer note, use note.supersede instead.",
  input: ExactVersion,
  output: NoteView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, revision }, context) => {
    const desk = await openDesk(context);
    const open = await openNote(desk, id);
    const { note } = open;
    // Before the role check, whose refusal would say that another person's draft exists.
    const version = versionOf(desk, note, revision);
    if (!desk.admin && !desk.answersFor(version.person)) {
      throw new CommandError("forbidden", "Only its author or an admin can withdraw a note.");
    }
    if (!desk.admin && version.body.activation === "always") {
      throw adminsOnly();
    }
    if (note.withdrawn?.revision !== revision) {
      checkWithdrawable(note, revision);
      await desk.withdraw({
        note: { id, revision, version: note.version },
        ...desk.me,
        operation: context.auditOperation?.() ?? null,
      });
    }
    const now = await openNote(desk, id);
    return { result: await viewOf(desk, now, versionOf(desk, now.note, revision)) };
  },
});
