// brief.add, brief.remove, brief.list, context.import, and context.export
// (concept/business-context.md#brand-context). Foundational workspace notes replace context.md
// once imported. Only admins or developers can publish an exact revision to the live brief.
import Type from "typebox";
import { checkedAccess, hasRole } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { CONTEXT_FILE } from "../brand-context.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { publicationOf } from "../notes/history.ts";
import { ExactVersion, NoteId } from "../notes/schema.ts";
import { newSubjectId } from "../repo/subject.ts";
import { NOTHING, strict } from "../strict.ts";
import { readBrief } from "./brief-read.ts";
import { defineExportCommand, defineImportCommand } from "./content-migration.ts";
import { openDesk, openNote } from "./note-access.ts";

const MAX_BRIEF_WORDS = 1000;
const MAX_NOTE_CHARS = 20_000;

const countWords = (text: string): number =>
  text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

async function briefContext(context: Context) {
  const desk = await openDesk(context);
  const { person } = await currentViewer(context);
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  const workspace = required(workspaceId, "Run subject.initialize before managing the brief.");
  const store = required(context.notes, "Notes store is not available.");
  return { desk, person, workspace, store };
}

function requirePublisher(person: Context["person"]): void {
  if (!person.admin && !hasRole(person, "developer")) {
    throw new CommandError(
      "forbidden",
      "Only an admin or a developer can publish to or remove from the company brief.",
    );
  }
}

async function checkBriefLimit(
  store: NonNullable<Context["notes"]>,
  workspace: string,
  id: string,
  newWords: number,
): Promise<void> {
  const existing = await store.brief(workspace);
  const otherIds = existing.filter((e) => e.note !== id).map((e) => e.note);
  const others = otherIds.length > 0 ? await store.find(workspace, { ids: otherIds }) : [];
  const otherWords = existing
    .filter((e) => e.note !== id)
    .reduce((sum, entry) => {
      const rec = others.find((n) => n.id === entry.note);
      const rev = rec?.revisions.find((r) => r.id === entry.revision);
      return sum + (rev === undefined ? 0 : countWords(rev.body.text));
    }, 0);
  if (otherWords + newWords > MAX_BRIEF_WORDS) {
    throw new CommandError(
      "conflict",
      `Adding this note would take the company brief past ${String(MAX_BRIEF_WORDS)} words. Shorten it or remove another brief note first.`,
    );
  }
}

export const briefAdd = defineCommand({
  name: "brief.add",
  description:
    "Publishes one exact published revision of a workspace note to the live company brief. Only an admin or developer can, including their own note, without a second approval. Ordinary notes never become foundational merely by being published.",
  input: ExactVersion,
  output: Type.Object(
    { id: NoteId, revision: ExactVersion.properties.revision, entries: Type.Integer() },
    strict,
  ),
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, revision }, context) => {
    const { desk, person, workspace, store } = await briefContext(context);
    requirePublisher(person);
    const { note } = await openNote(desk, id);
    const workspaceOnly = note.subjects.length === 1 && note.subjects[0]?.kind === "workspace";
    if (!workspaceOnly) {
      throw new CommandError(
        "conflict",
        "Only workspace-wide notes can be added to the company brief.",
      );
    }
    if (note.withdrawn !== undefined || note.erased !== undefined) {
      throw new CommandError("conflict", "A withdrawn or erased note can't be added to the brief.");
    }
    const version = note.revisions.find((r) => r.id === revision);
    if (version === undefined || publicationOf(note, revision) === undefined) {
      throw new CommandError(
        "conflict",
        "Publish that revision first. Only published revisions can join the company brief.",
      );
    }
    await checkBriefLimit(store, workspace, id, countWords(version.body.text));
    const operation = required(
      context.auditOperation?.(),
      "Publishing to the brief needs the audit log to have recorded it first.",
    );
    await store.setBrief(workspace, { note: id, revision, ...desk.me, operation });
    const after = await store.brief(workspace);
    return { result: { id, revision, entries: after.length } };
  },
});

export const briefRemove = defineCommand({
  name: "brief.remove",
  description:
    "Removes a note from the live company brief. The note itself stays in its workspace history.",
  input: Type.Object({ id: NoteId }, strict),
  output: Type.Object({ id: NoteId, removed: Type.Boolean() }, strict),
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => {
    const { person, workspace, store } = await briefContext(context);
    requirePublisher(person);
    const removed = await store.removeBrief(workspace, id);
    return { result: { id, removed } };
  },
});

export const briefList = defineCommand({
  name: "brief.list",
  description: "Lists the published foundational note revisions currently in the company brief.",
  input: NOTHING,
  output: Type.Object(
    {
      migrated: Type.Boolean(),
      entries: Type.Array(
        Type.Object(
          {
            id: NoteId,
            revision: ExactVersion.properties.revision,
            author: Type.String(),
            publishedAt: Type.String(),
            text: Type.String(),
          },
          strict,
        ),
      ),
    },
    strict,
  ),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => {
    const desk = await openDesk(context);
    const brief = await readBrief(context);
    return {
      result: {
        migrated: brief?.migrated ?? false,
        entries: desk.mask([...(brief?.parts ?? [])]),
      },
    };
  },
});

function checkImportText(text: string | undefined): string {
  const trimmed = text?.trim() ?? "";
  if (trimmed.length > MAX_NOTE_CHARS) {
    throw new CommandError(
      "invalid_file",
      `context.md exceeds ${String(MAX_NOTE_CHARS)} characters. Shorten it before importing.`,
    );
  }
  if (countWords(trimmed) > MAX_BRIEF_WORDS) {
    throw new CommandError(
      "invalid_file",
      `context.md exceeds ${String(MAX_BRIEF_WORDS)} words. Shorten it before importing.`,
    );
  }
  return trimmed;
}

export const contextImport = defineImportCommand({
  name: "context.import",
  description:
    "Imports context.md into a foundational workspace note as the single authority for the company brief, then removes context.md. Omit confirm to preview; pass confirm: true to import.",
  confirmDescription: "Set to true to import context.md into a foundational note and remove it.",
  output: Type.Object(
    {
      imported: Type.Boolean(),
      alreadyImported: Type.Boolean(),
      fileRemoved: Type.Boolean(),
      preview: Type.Boolean(),
      noteId: Type.Optional(NoteId),
    },
    strict,
  ),
  kind: "brief",
  file: CONTEXT_FILE,
  what: "the company brief",
  message: "Move company brief to foundational notes",
  parse: async (_context, text) => Promise.resolve(checkImportText(text)),
  persist: async (context, { events, workspace, actor }, trimmed, { sourceCommit, fileHash }) => {
    const notes = required(context.notes, "Notes store is not available. Run stack.migrate first.");
    const operation = required(
      context.auditOperation?.(),
      "Importing the brief needs the audit log to have recorded it first.",
    );
    let noteId: string | undefined;
    if (trimmed.length > 0) {
      noteId = newSubjectId();
      const revId = newSubjectId();
      await notes.save(workspace, {
        note: { id: noteId, subjects: [{ kind: "workspace", id: workspace }], version: 0 },
        revision: { id: revId, ...actor, base: null, body: { text: trimmed } },
        action: { what: "published", ...actor, revision: revId, operation },
      });
      await notes.setBrief(workspace, { note: noteId, revision: revId, ...actor, operation });
    }
    await events.setAuthority(workspace, { kind: "brief", sourceCommit, fileHash, ...actor });
    return (fileRemoved) => ({
      imported: noteId !== undefined,
      alreadyImported: false,
      fileRemoved,
      preview: false,
      ...(noteId !== undefined && { noteId }),
    });
  },
  format: (state, trimmed) => ({ imported: (trimmed?.length ?? 0) > 0, ...state }),
});

export const contextExport = defineExportCommand({
  name: "context.export",
  description:
    "Exports the current foundational brief notes back to context.md, commits the file, and returns authority to context.md.",
  confirmDescription: "Set to true to export the brief back to context.md.",
  output: Type.Object({ exported: Type.Boolean() }, strict),
  kind: "brief",
  file: CONTEXT_FILE,
  message: "Export company brief to context.md",
  what: "the company brief",
  build: async (context) => {
    const brief = await readBrief(context);
    const text = brief === undefined ? "" : `${brief.text.trimEnd()}\n`;
    return { text, result: { exported: text.length > 0 } };
  },
});
