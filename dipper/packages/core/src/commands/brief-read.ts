// Reads the company brief from published foundational notes once migrated, or from context.md
// until migration (concept/business-context.md#brand-context).
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { briefForModel, readBrandContext } from "../brand-context.ts";
import type { Context } from "../command.ts";
import { publicationOf } from "../notes/history.ts";
import type { NoteRecord, NoteRevision } from "../notes/store.ts";

interface BriefNotePart {
  readonly id: string;
  readonly revision: string;
  readonly author: string;
  readonly publishedAt: string;
  readonly text: string;
}

/** Removing the last note empties the brief, but doesn't move it back to context.md. */
interface AssembledBrief {
  readonly text: string | undefined;
  readonly migrated: boolean;
  readonly parts: readonly BriefNotePart[];
}

export async function briefWorkspace(
  context: Pick<Context, "repoDir" | "events" | "notes">,
): Promise<string | undefined> {
  if (context.events === undefined || context.notes === undefined) {
    return undefined;
  }
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  if (workspaceId === undefined) {
    return undefined;
  }
  const auth = await context.events.authority(workspaceId, "brief");
  return auth === undefined ? undefined : workspaceId;
}

function pinnedPart(note: NoteRecord | undefined, revisionId: string): BriefNotePart | undefined {
  if (note === undefined || note.withdrawn !== undefined || note.erased !== undefined) {
    return undefined;
  }
  const pub = publicationOf(note, revisionId);
  const rev: NoteRevision | undefined = note.revisions.find((r) => r.id === revisionId);
  if (pub === undefined || rev === undefined) {
    return undefined;
  }
  return {
    id: note.id,
    revision: rev.id,
    author: rev.email,
    publishedAt: pub.at,
    text: rev.body.text,
  };
}

/** Reads the active brief entries as notes (always workspace-scoped published revisions). */
export async function readBrief(
  context: Pick<Context, "repoDir" | "events" | "notes">,
): Promise<AssembledBrief> {
  const workspace = await briefWorkspace(context);
  if (workspace === undefined || context.notes === undefined) {
    return { text: await readBrandContext(context.repoDir), migrated: false, parts: [] };
  }
  const entries = await context.notes.brief(workspace);
  const records =
    entries.length === 0
      ? []
      : await context.notes.find(workspace, { ids: entries.map((entry) => entry.note) });
  const byId = new Map(records.map((r) => [r.id, r]));
  const parts = entries
    .map((entry) => pinnedPart(byId.get(entry.note), entry.revision))
    .filter((part): part is BriefNotePart => part !== undefined);
  return {
    text: parts.length === 0 ? undefined : parts.map((p) => p.text.trim()).join("\n\n"),
    migrated: true,
    parts,
  };
}

/** Reads the company brief for an AI model prompt, masked unless the person has the pii scope. */
export async function readBriefForModel(
  context: Pick<Context, "repoDir" | "events" | "notes" | "person">,
  knownReader = true,
): Promise<string | undefined> {
  const { text } = await readBrief(context);
  return briefForModel(text, knownReader ? context.person : undefined);
}
