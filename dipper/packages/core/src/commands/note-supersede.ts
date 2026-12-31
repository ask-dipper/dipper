// note.supersede: marks a published note as replaced by a newer one, without changing a word of either
// (concept/business-context.md#notes).
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError, invalidInput, required } from "../errors.ts";
import { audienceOf, liveRevision } from "../notes/history.ts";
import { ExactVersion, NoteView } from "../notes/schema.ts";
import type { NoteRecord, NoteRevision } from "../notes/store.ts";
import { strict } from "../strict.ts";
import { adminsOnly, audienceWithin } from "./note-delivery.ts";
import { type Desk, openDesk, openNote, versionOf, viewOf } from "./note-access.ts";
import { notReplaced, outdated } from "./note-supersession.ts";

/** The exact version given, which must be the one published now. */
async function published(desk: Desk, { id, revision }: ExactVersion) {
  const open = await openNote(desk, id);
  const version = versionOf(desk, open.note, revision);
  const live = liveRevision(open.note);
  if (live === undefined) {
    throw new CommandError("conflict", "Publish the note first. Only published notes can be used.");
  }
  if (live !== revision) {
    throw outdated();
  }
  return { open, version };
}

/**
 * Whether everyone who can read the original can read the replacement, whoever they are: it is about
 * nothing the original isn't, and for everyone the original is for. Every reader of a note can open the workspace itself.
 */
function readableByAll(original: NoteRecord, replacement: NoteRecord): boolean {
  const about = new Set(original.subjects.map(({ kind, id }) => `${kind}:${id}`));
  return (
    audienceWithin(audienceOf(original), audienceOf(replacement)) &&
    replacement.subjects.every(({ kind, id }) => kind === "workspace" || about.has(`${kind}:${id}`))
  );
}

function checkMayReplace(desk: Desk, { person, body }: NoteRevision): void {
  if (!desk.edits && !desk.answersFor(person)) {
    throw new CommandError(
      "forbidden",
      "Only its author, an editor, a developer or an admin can mark a note as replaced.",
    );
  }
  if (!desk.admin && body.activation === "always") {
    throw adminsOnly();
  }
}

export const noteSupersede = defineCommand({
  name: "note.supersede",
  description:
    "Marks a published note as replaced by another published note. Its author, an editor, a developer or an admin can, if they can read both. Only an admin can for a note that is always included. Every reader of the original sees which note replaced it. Neither note's words change, no new version of the original can be published, and it can't be undone.",
  guidance:
    "Use it when a newer note takes the place of an old one. To fix part of a note, write a correction with note.create instead. The replacement must be about the same things as the original, or fewer of them.",
  input: Type.Object(
    {
      original: Type.Object(ExactVersion.properties, {
        ...strict,
        description: "The published version that no longer holds.",
      }),
      replacement: Type.Object(ExactVersion.properties, {
        ...strict,
        description: "The published version that takes its place.",
      }),
    },
    strict,
  ),
  output: NoteView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ original, replacement }, context) => {
    if (original.id === replacement.id) {
      throw invalidInput("A note can't replace itself. Revise it and publish the new version.");
    }
    const desk = await openDesk(context);
    const { open, version } = await published(desk, original);
    const { note } = open;
    const by = note.superseded?.by;
    const done = by?.id === replacement.id && by.revision === replacement.revision;
    const next = await openNote(desk, replacement.id);
    // Before the role check, whose refusal would say that another person's draft exists.
    versionOf(desk, next.note, replacement.revision);
    checkMayReplace(desk, version);
    if (!done) {
      await published(desk, replacement);
      await notReplaced(desk, note, "Another note already replaced this one.");
      await notReplaced(
        desk,
        next.note,
        "The replacement was itself replaced. Use the note that replaced it.",
      );
      if (!readableByAll(note, next.note)) {
        throw new CommandError(
          "conflict",
          "The replacement covers things that not every reader of the original can see. Publish a replacement about the same things, for the same people, as the original.",
        );
      }
      const operation = required(
        context.auditOperation?.(),
        "Replacing a note needs the audit log to have recorded it first.",
      );
      await desk.supersede({
        original: { ...original, version: note.version },
        replacement: { ...replacement, version: next.note.version },
        ...desk.me,
        operation,
      });
    }
    const now = await openNote(desk, original.id);
    return { result: await viewOf(desk, now, versionOf(desk, now.note, original.revision)) };
  },
});
