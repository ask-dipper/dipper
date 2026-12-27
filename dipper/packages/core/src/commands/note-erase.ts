// note.erase: admin erasure of a note's text across all revisions and derived work copies,
// leaving a content-free record (concept/privacy-and-retention.md).
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { NoteId } from "../notes/schema.ts";
import { strict } from "../strict.ts";
import { signedIn } from "../surface.ts";
import { openEraser } from "./note-access.ts";

const CHAT_TASKS = ["command:chat.call", "command:chat.allowed"] as const;

const LIMITS =
  "Any matching note text, effective days, evidence links and stored work copies have been erased. Previously quoted text in append-only chat transcripts, routine summaries, backups and outside AI providers may remain.";

export const noteErase = defineCommand({
  name: "note.erase",
  description:
    "Irreversibly erases a note's text, effective days, evidence links and stored work copies across every version, leaving a content-free record. Admins run it from the CLI or a signed-in web session after confirming. Replies the same whether or not the note existed.",
  input: Type.Object(
    {
      id: NoteId,
      confirm: Type.Literal(true, {
        description: "Set to true to confirm irreversible erasure of the note's text.",
      }),
    },
    strict,
  ),
  output: Type.Object(
    {
      id: NoteId,
      erased: Type.Literal(true),
      limits: Type.String(),
    },
    strict,
  ),
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: false,
  agent: false,
  webSession: true,
  run: async ({ id }, context) => {
    if (!signedIn(context.surface)) {
      throw new CommandError(
        "forbidden",
        "Erasing a note can only be run from the CLI or a signed-in web session.",
      );
    }
    const eraser = await openEraser(context);
    const operation = required(
      context.auditOperation?.(),
      "Erasing a note needs the audit log to have recorded it first.",
    );
    await eraser.erase({ id, operation });
    await context.work?.clearContaining(id, CHAT_TASKS);
    return { result: { id, erased: true as const, limits: LIMITS } };
  },
});
