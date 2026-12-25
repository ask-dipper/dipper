// context.get and context.publish: the brand context file, context.md
// (concept/business-context.md#brand-context). Admins change it by asking the agent, which drafts
// the text for them to publish. Each change commits like a publish.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { brandContextWarnings, CONTEXT_FILE, readBrandContext } from "../brand-context.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { hasContactMask, maskContacts } from "../privacy/mask.ts";
import { contactsMaskedFor } from "../surface.ts";
import { changeRepoFile } from "../model/change-repo.ts";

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
    const text = await readBrandContext(context.repoDir);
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
      result: await changeRepoFile(context, CONTEXT_FILE, (before) => {
        if (
          contactsMaskedFor(context) &&
          before !== undefined &&
          hasContactMask(saved) &&
          maskContacts(before) !== before
        ) {
          throw new CommandError(
            "conflict",
            "The brand context contains contact details hidden from this chat. Edit the full text from the CLI so the saved details are preserved.",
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
