// Asks the person once about several like changes one request means, such as four schedule times
// or five discarded drafts (concept/commands.md, "The in-app agent asks before a write"). It takes
// only what Dipper may merge: a command that would ask first and that auto-allow.ts in core judges
// safe, so nothing that deletes warehouse data, changes who gets in, or sends something outside
// Dipper hides in a list. Each allowed call still runs as the person, through its own command.
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { batchProblem, selectionProblem, TogetherInput } from "../hooks/write-checks.ts";
import { togetherQuestion } from "../hooks/wordings.ts";
import { keepBatch } from "../hooks/writes.ts";
import { callContext, type Runtime } from "../runtime.ts";
import { ASK_TOGETHER } from "../command-runtime/command-names.ts";

const failed = (text: string) => ({ isError: true, output: [{ type: "text" as const, text }] });

const DESCRIPTION =
  "Asks the person once about 2 to 50 changes that one request means, such as several schedule times, discarded drafts, removed metrics, renames, or history loads. Give each exact call: the command and its input, in the order to make them. Use it whenever two or more changes that ask first come from the same request, in place of one question each. On Allow, Dipper makes each itself, one by one in that order, and reports each result. It refuses a change that deletes warehouse data, changes who gets in or who sees something, such as an event's or a skill's publish or an app's visibility, or reaches outside Dipper: run that one by itself. Ask about warehouse tabs separately so the person sees a sample. It also refuses load.history.extend with load.history.start for the same load, which need separate answers. Publish several model drafts or joins with publish_cube_drafts.";

export function askTogetherTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: ASK_TOGETHER,
    description: DESCRIPTION,
    parameters: TogetherInput,
    replay: "unsafe",
    execute: async ({ calls }, api, context) => {
      const as = await callContext(runtime, api, context);
      const asks = calls.map(({ command, input = {} }) => ({ command, input }));
      const problem = batchProblem(as, asks) ?? (await selectionProblem(asks, api, context));
      if (problem !== undefined) {
        return failed(problem);
      }
      const question = await togetherQuestion(as, asks);
      await keepBatch(runtime, api, { asks, question }, context);
      return {
        output: [
          {
            type: "text",
            text: `Dipper asked the person once about these ${String(asks.length)} changes. End your turn now. If they allow it, Dipper makes each itself, one by one, and their answer arrives as their next message with each result. Don't run them yourself.`,
          },
        ],
      };
    },
  });
}
