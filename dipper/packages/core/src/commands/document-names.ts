// Immutable revisions remember groups and scopes by name. Changing a current audience
// is a separate admin decision, and an old name can't be given to someone new.
import { deliveryNames } from "../access/audience.ts";
import { currentViewer } from "../access/subjects.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { liveRevision } from "../notes/history.ts";

async function inNotes(context: Context) {
  const { workspaceId, notes } = await currentViewer(context);
  const live = new Set<string>();
  const all = new Set<string>();
  if (workspaceId === undefined || !notes) {
    return { live, all };
  }
  for (const note of await notes.find(workspaceId, {})) {
    const current = liveRevision(note);
    for (const revision of note.revisions) {
      for (const name of deliveryNames(revision.body)) {
        all.add(name);
        if (current === revision.id) {
          live.add(name);
        }
      }
    }
    if (note.erased) {
      for (const name of deliveryNames(note.erased)) {
        all.add(name);
      }
    }
  }
  return { live, all };
}

export async function checkDocumentNames(
  context: Context,
  added: ReadonlySet<string>,
  removed?: string,
): Promise<void> {
  if (!added.size && removed === undefined) {
    return;
  }
  const { live, all } = await inNotes(context);
  if (removed !== undefined && live.has(removed)) {
    throw new CommandError(
      "conflict",
      `A published note names ${removed} in audience or alwaysFor. An admin with access must change that first.`,
    );
  }
  for (const name of added) {
    if (all.has(name)) {
      throw new CommandError(
        "conflict",
        `A note used ${name} in its audience. Choose a different name so nobody inherits its history.`,
      );
    }
  }
}
