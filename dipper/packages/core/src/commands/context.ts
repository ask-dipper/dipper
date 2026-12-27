// context.get and context.publish: the brand context file, context.md
// (concept/business-context.md#brand-context). Admins change it by asking the agent, which drafts
// the text for them to publish. Each change commits like a publish.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { brandContextWarnings, CONTEXT_FILE } from "../brand-context.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { risksReplacingContacts } from "../surface.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { briefWorkspace, readBrief } from "./brief-read.ts";

const Warnings = Type.Array(Type.String(), {
  description:
    "What to fix that doesn't stop the file from being used, such as a percentage or a length past about 1,000 words.",
});

export const contextGet = defineCommand({
  name: "context.get",
  description:
    "Returns the brand context file, context.md: who the brand is, what it sells, its seasons and channels, and how its team talks. Null when the brand has none. Queries win when it disagrees with them.",
  input: NOTHING,
  output: Type.Object({ text: Type.Union([Type.String(), Type.Null()]), warnings: Warnings }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => {
    const { text } = await readBrief(context);
    return {
      result: {
        text: text ?? null,
        warnings: text === undefined ? [] : brandContextWarnings(text),
      },
    };
  },
});

export const contextPublish = defineCommand({
  name: "context.publish",
  description:
    "Replaces the brand context file, context.md, with the text, and commits the change as the person. Admins only. Show the person the whole text first. It returns warnings for numbers Dipper can calculate and for length, which the person should fix.",
  input: Type.Object(
    {
      text: Type.String({
        minLength: 1,
        description:
          "The whole file, in Markdown: who the brand is, what it sells, its seasons and channels, and the words its team uses. No percentages or amounts of money.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ text: Type.String(), warnings: Warnings }),
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  admin: true,
  run: async ({ text }, context) => {
    const saved = text.endsWith("\n") ? text : `${text}\n`;
    return {
      result: await changeRepoFile(context, CONTEXT_FILE, async (before) => {
        // Check under the same lock as import and export, even when no notes are pinned.
        if ((await briefWorkspace(context)) !== undefined) {
          throw new CommandError(
            "conflict",
            "The company brief now comes from foundational workspace notes. Publish a workspace note with note.publish and pin it with brief.add.",
          );
        }
        if (risksReplacingContacts(context.surface, before, saved)) {
          throw new CommandError(
            "conflict",
            "Placeholders could replace contact details in the brief. If you can see those details, read the full text with context.get and edit that copy. Otherwise, edit the full text from the CLI.",
          );
        }
        return {
          text: saved,
          message: "Change the brand context",
          result: { text: saved, warnings: brandContextWarnings(saved) },
        };
      }),
    };
  },
});
