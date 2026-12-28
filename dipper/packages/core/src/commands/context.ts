// context.get, context.history and context.publish: the brand context
// (concept/business-context.md#brand-context). Admins change it by asking the agent, which drafts
// the text for them to publish. Every version is kept.
import Type from "typebox";
import { brandContextWarnings, BrandVersion } from "../brand-context.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { NOTHING } from "../strict.ts";
import { risksReplacingContacts } from "../surface.ts";

const HISTORY_SIZE = 20;

const Warnings = Type.Array(Type.String(), {
  description:
    "What to fix that doesn't stop the text from being used, such as a percentage or a length past about 1,000 words.",
});

export const contextGet = defineCommand({
  name: "context.get",
  description:
    "Returns the brand context: who the brand is, what it sells, its seasons and channels, and how its team talks. Null when the brand has none. Queries win when it disagrees with them.",
  input: NOTHING,
  output: Type.Object({ text: Type.Union([Type.String(), Type.Null()]), warnings: Warnings }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, { brandContext }) => {
    const text = (await brandContext?.latest())?.text;
    return {
      result: {
        text: text ?? null,
        warnings: text === undefined ? [] : brandContextWarnings(text),
      },
    };
  },
});

export const contextHistory = defineCommand({
  name: "context.history",
  description: `Returns the newest ${String(HISTORY_SIZE)} versions of the brand context, the current one first, with who published each and when. To go back to one, publish its text again with context.publish.`,
  input: NOTHING,
  output: Type.Object({ versions: Type.Array(BrandVersion) }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  admin: true,
  run: async (_input, context) => ({
    result: {
      versions: await kept(context.brandContext, "The brand context is").history(HISTORY_SIZE),
    },
  }),
});

export const contextPublish = defineCommand({
  name: "context.publish",
  description:
    "Replaces the brand context with the text, under the person's name. Earlier versions are kept. Admins only. Show the person the whole text first. It returns warnings for numbers Dipper can calculate and for length, which the person should fix.",
  input: Type.Object(
    {
      text: Type.String({
        minLength: 1,
        description:
          "The whole text, in Markdown. Open with what the company is and sells, in a plain sentence or two, not its story. Then its customers, seasons and channels, and the words its team uses. No percentages or amounts of money.",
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
    const store = kept(context.brandContext, "The brand context is");
    const before = await store.latest();
    if (risksReplacingContacts(context.surface, before?.text, text)) {
      throw new CommandError(
        "conflict",
        "Placeholders could replace contact details in the brand context. If you can see those details, read the full text with context.get and edit that copy. Otherwise, edit the full text from the CLI.",
      );
    }
    const by = context.person.email;
    if (!(await store.publish({ text, by, replaces: before?.version ?? 0 }))) {
      throw new CommandError(
        "conflict",
        "Someone else just changed the brand context. Read it again with context.get, then publish your change to that text.",
      );
    }
    return { result: { text, warnings: brandContextWarnings(text) } };
  },
});
