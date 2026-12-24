import {
  addressed,
  resultOf,
  feedbackFooter,
  runCommand,
  skillsFor,
  type Context,
  type RoutineRunner,
} from "@dipper/core";
import { keepFiles } from "./attachments/csv-files.ts";
import { skillBlock } from "./conversations/skill-run.ts";
import { HOSTED } from "./sections/rules.ts";
import type { ChatBackend } from "./runtime.ts";
import { mcpCallFirst } from "./mcp-servers.ts";
import { promptContent } from "./prompt-content.ts";
import { writePreview } from "./write-preview.ts";

export function hostedBackend(
  load: (email: string) => Promise<Context>,
  late: { runner?: RoutineRunner },
): ChatBackend {
  const contextOf = async (email: string): Promise<Context> => ({
    ...(await load(email)),
    surface: { name: "chat" },
    ...(late.runner === undefined ? {} : { routineRunner: late.runner }),
  });
  return {
    rules: { name: "hosted", text: HOSTED },
    follow: contextOf,
    routineContext: contextOf,
    offerGapTool: false,
    contextOf: async (email, _hosts, conversation) => {
      const owner = await contextOf(email);
      return {
        ...owner,
        mcpCallFirst: async (input) => mcpCallFirst(owner, input),
        addressMessage: async (input) => addressed(owner, input),
        maySendUnasked: async (input, origin) =>
          resultOf(
            await runCommand("inbox.check", input, {
              ...owner,
              ...(origin ? { origin } : {}),
            }),
          ) === true,
        run: async (name, input, call, answered) =>
          runCommand(name, input, { ...owner, ...call, inboxApproved: answered }),
        prompt: () => promptContent(owner),
        preview: async (name, input, detail) => {
          if (
            name === "feedback.file" &&
            conversation !== undefined &&
            owner.issues !== undefined
          ) {
            return {
              title: undefined,
              summary: [
                feedbackFooter({ ...owner, origin: { conversation } }),
                owner.issues.destination,
              ]
                .filter(Boolean)
                .join("\n\n"),
            };
          }
          return writePreview(owner, name, input, detail);
        },
      };
    },
    keepFiles: async (email, conversation, checked) =>
      keepFiles((await contextOf(email)).attachedFiles, { conversation, person: email }, checked),
    skill: async (email, name, hasText) => {
      const skill = (await skillsFor(await contextOf(email))).find((each) => each.name === name);
      return skill === undefined ? undefined : skillBlock(skill, hasText);
    },
  };
}
