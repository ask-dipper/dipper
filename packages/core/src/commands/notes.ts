import Type from "typebox";
import { defineCommand } from "../command.ts";
import { changeLibrary } from "../library/db.ts";
import { strict } from "../strict.ts";
import { notes } from "../notes/records.ts";
import { dataHome } from "../notes/model.ts";
import { noteContext } from "../notes/objects.ts";
import { writeContext } from "../notes/operation.ts";
import { unlinkTargets } from "../notes/lifecycle.ts";
import { NoteObjects, References, LinkNote } from "../notes/object-schema.ts";
import { linkNote, references } from "../notes/references.ts";
import { mayShare, noteDetail, visibleNotes } from "../notes/access.ts";
import {
  CheckNote,
  NoteDetail,
  NoteDownload,
  NoteFilter,
  NoteHome,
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
  run: async (filter, ctx) => ({
    result: {
      notes: visibleNotes(await noteContext(ctx)).filter((note) => matchesNote(note, filter)),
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
  run: async ({ id }, ctx) => ({ result: noteDetail(await noteContext(ctx), notes.find(ctx, id)) }),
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
  run: async (input, ctx) => ({
    result: await writeContext(
      ctx,
      (scope) => changeLibrary(scope, (db) => writeNote(scope, db, input)),
      dataHome(input.home),
    ),
  }),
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
  run: async (input, ctx) => ({
    result: await writeContext(ctx, (scope) => checkNote(scope, input, "Verified")),
  }),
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
  run: async (input, ctx) => ({
    result: await writeContext(ctx, (scope) => checkNote(scope, input, "Disputed")),
  }),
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
  run: async ({ id }, context) => {
    const ctx = await noteContext(context);
    if (id !== undefined) {
      const note = noteDetail(ctx, notes.find(ctx, id));
      return Promise.resolve({ result: { markdown: note.body, name: `${id.slice(5)}.md` } });
    }
    const shared = visibleNotes(ctx).filter((note) => matchesNote(note, { visibility: "Shared" }));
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
    await writeContext(ctx, (scope) => {
      changeLibrary(scope, (db) => {
        editable(scope, db, id, version);
        notes.remove(db, id);
        unlinkTargets(db, new Set([id]));
      });
    });
    return Promise.resolve({ result: { id } });
  },
});

const noteHomes = defineCommand({
  name: "note.homes",
  description:
    "Lists accessible objects and their audiences. Choose a home you can edit to attach shared Context. A link never grants access.",
  input: Type.Object({}, strict),
  output: NoteObjects,
  role: "viewer",
  effects: "read",
  mcp: false,
  run: async (_, ctx) => ({
    result: [...(await noteContext(ctx, true)).objects.values()].map((entry) => entry.object),
  }),
});
const noteReferences = defineCommand({
  name: "note.references",
  description:
    "Shows notes owned by an item, its parts, working dependencies, outgoing links and mentions that you can see. Links never include other notes automatically.",
  input: Type.Object({ id: NoteHome }, strict),
  output: References,
  role: "viewer",
  effects: "read",
  mcp: false,
  run: async ({ id }, ctx) => ({ result: references(await noteContext(ctx, true), id) }),
});
const noteLink = defineCommand({
  name: "note.link",
  description:
    "Links an editable object or note to another accessible item, or removes that reference. This is a mention, independent of ownership, sharing and working dependencies.",
  input: LinkNote,
  output: References,
  role: "viewer",
  effects: "write",
  mcp: false,
  run: async (input, ctx) => ({
    result: await writeContext(ctx, (scope) => linkNote(scope, input), true),
  }),
});

export const noteCommands = [
  noteHomes,
  noteReferences,
  noteLink,
  noteList,
  noteGet,
  noteSave,
  noteVerify,
  noteDispute,
  noteExport,
  noteRemove,
];
