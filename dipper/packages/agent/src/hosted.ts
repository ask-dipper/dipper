import {
  addressed,
  explainChange,
  feedbackFooter,
  guidanceFor,
  runCommand,
  runsAllowed,
  skillsFor,
  templateSkill,
  type Asked,
  type Context,
  type RoutineRunner,
} from "@dipper/core";
import { keepFiles } from "./attachments/csv-files.ts";
import { skillBlock } from "./conversations/skill-run.ts";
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
    personContext: contextOf,
    contextOf: async (email, conversation) => {
      const owner = await contextOf(email);
      return {
        ...owner,
        runsAllowed: async (input) => runsAllowed(owner, input),
        mcpCallFirst: async (input) => mcpCallFirst(owner, input),
        addressRequest: async (input) => addressed(owner, input),
        run: async (name, input, call, answered) =>
          runCommand(name, input, { ...owner, ...call, inboxApproved: answered }),
        prompt: () => promptContent(owner),
        guidance: async (app, unattended) => guidanceFor(owner, app, unattended),
        ...(owner.quickWriter === undefined
          ? {}
          : { explain: async (asked: Asked) => explainChange({ run: runCommand }, owner, asked) }),
        preview: async (name, input, detail, signal) => {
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
          const as = {
            ...owner,
            ...(conversation === undefined ? {} : { origin: { conversation } }),
            ...(signal === undefined ? {} : { signal }),
          };
          return writePreview(as, name, input, detail);
        },
      };
    },
    keepFiles: async (email, conversation, files) =>
      keepFiles((await contextOf(email)).attachedFiles, { conversation, person: email }, files),
    skill: async (email, name, hasText) => {
      const context = await contextOf(email);
      const listed = (await skillsFor(context)).find((each) => each.name === name);
      const skill = listed ?? (await templateSkill(context.person, name));
      return skill === undefined ? undefined : skillBlock(skill, hasText);
    },
  };
}
