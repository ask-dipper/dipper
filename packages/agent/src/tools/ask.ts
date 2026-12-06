// The `ask` tool (concept/chat.md#asking-questions). It stores the questions with the conversation
// and ends the run, so nothing waits in memory: the person's answers, or a new message instead,
// arrive later as their next message, even after a restart.
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { QuestionsDoc } from "../conversations/docs.ts";
import { AskInput, checkQuestions } from "../conversations/questions.ts";

const ASK = "ask";

/** When to ask, which the AI model reads with the tool (concept/chat.md#asking-questions). */
export const ASK_DESCRIPTION = `Asks the person one to four multiple-choice questions at once, and ends your turn. Their answers arrive as their next message. Use it only when two reasonable readings would give very different numbers and nothing on the page, in the conversation, or in the brand context points to one, when it is unclear which app, hub, or channel a change or post should go to, when the person asks you to make something without saying what it holds, such as some segments, or without what decides which rows or numbers it holds, such as the cutoff for big orders, when neither the conversation nor the brand context gives it, or before a change that is hard to undo. Otherwise take the likely reading and say what you assumed. Don't ask about what is easy to change afterward, such as chart type: do it, and say how to change it. Put everything unclear into one call. Each question has a header of up to 16 characters and two to four options, the recommended one first, ending with "(Recommended)". An option may name the Cube member it means as metric. Dipper adds an "Other" choice with a text box itself.`;

export function askTool(): ToolRegistration {
  return defineTool({
    name: ASK,
    description: ASK_DESCRIPTION,
    parameters: AskInput,
    // Storing the same call's questions again changes nothing, so a rerun is harmless.
    replay: "safe",
    execute: async (args, api, context) => {
      const problem = checkQuestions(args);
      if (problem !== undefined) {
        return { output: [{ type: "text", text: problem }], isError: true };
      }
      await api.commit(async (tx) => {
        const doc = await tx.doc(QuestionsDoc, api.conversationId);
        if (!doc.open.some(({ id }) => id === api.callId)) {
          doc.open.push({ id: api.callId, kind: "ask", questions: args.questions });
        }
      }, context);
      return {
        output: [
          {
            type: "text",
            text: "Dipper showed the questions to the person. Their answers arrive as their next message, so end your turn now without guessing.",
          },
        ],
      };
    },
  });
}
