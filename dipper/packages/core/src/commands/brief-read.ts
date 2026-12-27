// Reads the company brief from published foundational notes once migrated, or from context.md
// until migration (concept/business-context.md#brand-context).
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { readBrandContext, readBrandContextForModel } from "../brand-context.ts";
import type { Context } from "../command.ts";
import { publicationOf } from "../notes/history.ts";
import type { NoteRecord, NoteRevision } from "../notes/store.ts";
import { maskContacts, seesContacts } from "../privacy/mask.ts";

interface BriefNotePart {
  readonly id: string;
  readonly revision: string;
  readonly author: string;
  readonly publishedAt: string;
  readonly text: string;
}

export interface AssembledBrief {
  readonly text: string;
  readonly migrated: boolean;
  readonly parts: readonly BriefNotePart[];
}

async function briefWorkspace(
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
): Promise<AssembledBrief | undefined> {
  const workspace = await briefWorkspace(context);
  if (workspace === undefined || context.notes === undefined) {
    const file = await readBrandContext(context.repoDir);
    return file === undefined ? undefined : { text: file, migrated: false, parts: [] };
  }
  const entries = await context.notes.brief(workspace);
  if (entries.length === 0) {
    return undefined;
  }
  const records = await context.notes.find(workspace, { ids: entries.map((e) => e.note) });
  const byId = new Map(records.map((r) => [r.id, r]));
  const parts = entries
    .map((entry) => pinnedPart(byId.get(entry.note), entry.revision))
    .filter((part): part is BriefNotePart => part !== undefined);
  if (parts.length === 0) {
    return undefined;
  }
  return {
    text: parts.map((p) => p.text.trim()).join("\n\n"),
    migrated: true,
    parts,
  };
}

/** Reads the company brief for an AI model prompt, masked unless the person has the pii scope. */
export async function readBriefForModel(
  context: Pick<Context, "repoDir" | "events" | "notes" | "person">,
  knownReader = true,
): Promise<string | undefined> {
  const workspace = await briefWorkspace(context);
  if (workspace === undefined) {
    return readBrandContextForModel(context.repoDir, knownReader ? context.person : undefined);
  }
  const brief = await readBrief(context);
  if (brief === undefined) {
    return undefined;
  }
  return knownReader && seesContacts(context.person.scopes) ? brief.text : maskContacts(brief.text);
}
