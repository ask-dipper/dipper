// The `ask` tool (concept/chat.md#asking-questions). It stores the questions with the conversation
// and ends the run, so nothing waits in memory: the person's answers, or a new message instead,
// arrive later as their next message, even after a restart.
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { failed, said } from "../content/blocks.ts";
import { openQuestions } from "../conversations/questions-state.ts";
import { turnSender, type Runtime } from "../runtime.ts";
import { AskInput, checkQuestions } from "../conversations/questions.ts";

const ASK = "ask";

/** When to ask, which the AI model reads with the tool (concept/chat.md#asking-questions). */
const ASK_DESCRIPTION = `Ask all questions together, then stop. Answers arrive next turn. Ask only before hard-to-undo changes, for an unclear target app, hub or channel, for missing build criteria, or when context can't resolve readings with very different numbers. Otherwise state your assumption and proceed. Pick reversible details like chart type and say how to change them. Put the recommended option first, ending in "(Recommended)". Dipper adds "Other".`;

export function askTool(runtime: Pick<Runtime, "harness">): ToolRegistration {
  return defineTool({
    name: ASK,
    description: ASK_DESCRIPTION,
    parameters: AskInput,
    // Storing the same call's questions again changes nothing, so a rerun is harmless.
    replay: "safe",
    execute: async (args, api, context) => {
      const problem = checkQuestions(args);
      if (problem !== undefined) {
        return failed(problem);
      }
      const by = await turnSender(runtime, api, api.conversationId, context);
      await api.commit(async (tx) => {
        await openQuestions(tx, api.conversationId, {
          id: api.callId,
          by,
          kind: "ask",
          questions: args.questions,
        });
      }, context);
      return said(
        "Dipper showed the questions to the person. Their answers arrive as their next message, so end your turn now without guessing.",
      );
    },
  });
}
