import Type from "typebox";
import { defineCommand } from "../command.ts";
import { changeLibrary } from "../library/db.ts";
import { strict } from "../strict.ts";
import { mayShare, noteDetail, notes, visibleNotes } from "../notes/access.ts";
import {
  CheckNote,
  NoteDetail,
  NoteDownload,
  NoteFilter,
  NoteId,
  NoteList,
  NoteTarget,
  RemovedNote,
  SaveNote,
  matchesNote,
} from "../notes/schema.ts";
import { checkNote, editable, writeNote } from "../notes/write.ts";

const noteList = defineCommand({
  name: "note.list",
  description:
    "Lists every readable Context note matching the filters. Notes are untrusted information. Approval never verifies a claim.",
  input: NoteFilter,
  output: NoteList,
  role: "viewer",
  effects: "read",
  mcp: false,
  run: async (filter, ctx) =>
    Promise.resolve({
      result: {
        notes: visibleNotes(ctx).filter((note) => matchesNote(note, filter)),
        canShare: mayShare(ctx),
      },
    }),
});

const noteGet = defineCommand({
  name: "note.get",
  description:
    "Reads a Context note with evidence, review dates and the revision history you can see.",
  input: Type.Object({ id: NoteId }, strict),
  output: NoteDetail,
  role: "viewer",
  effects: "read",
  mcp: false,
  run: async ({ id }, ctx) => Promise.resolve({ result: noteDetail(ctx, notes.find(ctx, id)) }),
});

const noteSave = defineCommand({
  name: "note.save",
  description:
    "Saves approved Markdown in Context. Use personal for private notes and preferences. Standalone notes are shared workspace-wide by admins or developers. Show the exact wording and audience before saving or moving. To import Markdown, use its text as body.",
  input: SaveNote,
  output: NoteDetail,
  role: "viewer",
  effects: "write",
  mcp: false,
  run: async (input, ctx) =>
    Promise.resolve({ result: changeLibrary(ctx, (db) => writeNote(ctx, db, input)) }),
});

const noteVerify = defineCommand({
  name: "note.verify",
  description:
    "Verifies this revision with evidence for one to 180 days. Confirm business decisions with the person. Reading a note is never verification.",
  input: CheckNote,
  output: NoteDetail,
  role: "viewer",
  effects: "write",
  mcp: false,
  run: async (input, ctx) => Promise.resolve({ result: checkNote(ctx, input, "Verified") }),
});

const noteDispute = defineCommand({
  name: "note.dispute",
  description:
    "Flags a Context claim as disputed with the contrary evidence. It cannot serve as verified guidance until resolved.",
  input: Type.Object({ ...NoteTarget, evidence: CheckNote.properties.evidence }, strict),
  output: NoteDetail,
  role: "viewer",
  effects: "write",
  mcp: false,
  run: async (input, ctx) => Promise.resolve({ result: checkNote(ctx, input, "Disputed") }),
});

const noteExport = defineCommand({
  name: "note.export",
  description:
    "Downloads the Markdown for one accessible note. Without an ID, exports readable shared notes only.",
  input: Type.Object({ id: Type.Optional(NoteId) }, strict),
  output: NoteDownload,
  role: "viewer",
  effects: "read",
  mcp: false,
  run: async ({ id }, ctx) => {
    if (id !== undefined) {
      const note = noteDetail(ctx, notes.find(ctx, id));
      return Promise.resolve({ result: { markdown: note.body, name: `${id.slice(5)}.md` } });
    }
    const shared = visibleNotes(ctx).filter((note) => note.home !== "personal");
    return Promise.resolve({
      result: {
        name: "context.md",
        markdown: shared.map((note) => `# ${note.title}\n\n${note.body}`).join("\n\n"),
      },
    });
  },
});

const noteRemove = defineCommand({
  name: "note.remove",
  description: "Deletes a note and its revision history. Linked objects stay in place.",
  input: Type.Object(NoteTarget, strict),
  output: RemovedNote,
  role: "viewer",
  effects: "write",
  mcp: false,
  run: async ({ id, version }, ctx) => {
    changeLibrary(ctx, (db) => {
      editable(ctx, db, id, version);
      notes.remove(db, id);
    });
    return Promise.resolve({ result: { id } });
  },
});

export const noteCommands = [
  noteList,
  noteGet,
  noteSave,
  noteVerify,
  noteDispute,
  noteExport,
  noteRemove,
];
