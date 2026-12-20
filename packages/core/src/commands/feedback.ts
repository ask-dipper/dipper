// feedback.file: a developer, admin or support account files an issue with the Dipper team about Dipper itself.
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

/** The same identifying details appear in the approval and the filed issue. */
export function feedbackFooter(context: Context): string {
  return [
    "---",
    `Filed by ${context.person.email}`,
    ...conversationLine(context),
    ...(context.issues?.details ?? []),
  ].join("\n");
}

export const feedbackFile = defineCommand({
  name: "feedback.file",
  description:
    "Sends product feedback, bug reports and feature requests to the Dipper team's private GitHub inbox. Only when asked, describe the goal, what happened and what should change. Include steps to reproduce a bug when known. Leave out secrets, client figures and customer details. After filing, give the issue number, not a private link.",
  input: Type.Object(
    {
      title: Type.String({
        minLength: 1,
        maxLength: 120,
        // One line, so the person sees where the title ends before allowing it.
        pattern: "^[^\\n\\r]+$",
        description: "The problem or suggestion in one line.",
      }),
      body: Type.String({
        minLength: 1,
        maxLength: 4000,
        description: "The goal, what happened and what should change.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ url: Type.String(), number: Type.Number() }),
  effects: "external",
  role: "developer",
  orAdmin: true,
  orSupport: true,
  chatOnly: true,
  run: async ({ title, body }, context) => ({
    result: await filerOf(context).file(
      { title, body: `${body}\n\n${feedbackFooter(context)}` },
      context.signal,
    ),
  }),
});
