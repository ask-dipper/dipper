// feedback.file: Dipper's support account files an issue with the Dipper team about Dipper itself.
// The text leaves this Dipper for GitHub, so the in-app agent asks the person before it is sent.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { IssueFiler } from "../feedback/issue-filer.ts";

function filerOf(context: Context): IssueFiler {
  if (context.issues === undefined) {
    throw new CommandError("upstream", "Filing feedback isn't set up here.");
  }
  return context.issues;
}

/**
 * The line that names the chat conversation a call came from. A conversation has no address of
 * its own, so the line gives its id and, when it is known, where this Dipper's pages are.
 */
function conversationLine({ origin, pagesUrl }: Context): string[] {
  if (origin === undefined) {
    return [];
  }
  const where = pagesUrl === undefined ? "" : ` at ${pagesUrl}`;
  return [`Conversation: ${origin.conversation}${where}`];
}

/** The body as it is filed: the text, then who filed it and from which conversation. */
function filedBody(body: string, context: Context): string {
  const footer = [`Filed by ${context.person.email}`, ...conversationLine(context)];
  return `${body}\n\n---\n${footer.join("\n")}`;
}

export const feedbackFile = defineCommand({
  name: "feedback.file",
  description:
    "Files an issue with the Dipper team about a problem in Dipper itself. Use it when the person asks to file feedback or report a bug. Write the title and body in your own words: what happened, what was expected, and the steps. Name the app when one is open. Leave out the brand's figures and customer details: the text leaves this Dipper for GitHub.",
  input: Type.Object(
    {
      title: Type.String({
        minLength: 1,
        maxLength: 120,
        // One line, so the person sees where the title ends before allowing it.
        pattern: "^[^\\n\\r]+$",
        description: "The problem in one line.",
      }),
      body: Type.String({
        minLength: 1,
        maxLength: 4000,
        description: "What happened, what was expected, and the steps.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ url: Type.String(), number: Type.Number() }),
  effects: "external",
  role: "viewer",
  support: true,
  run: async ({ title, body }, context) => ({
    result: await filerOf(context).file({ title, body: filedBody(body, context) }, context.signal),
  }),
});
