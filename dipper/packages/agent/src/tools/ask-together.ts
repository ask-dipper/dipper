// Asks the person once about several like changes one request means, such as four schedule times
// or five discarded drafts (concept/commands.md, "The in-app agent asks before a write"). It takes
// only what Dipper may merge: a command that would ask first and that auto-allow.ts in core lets
// share a question, so nothing that can't be undone, changes who gets in, or sends something outside
// Dipper hides in a list. In Auto, changes the person clearly asked for run without the question
// (run-together.ts). Each call still runs as the person, through its own command.
import { personKey } from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { failed, said } from "../content/blocks.ts";
import { batchProblem, selectionProblem, TogetherInput } from "../hooks/write-checks.ts";
import { togetherQuestion } from "../hooks/wordings.ts";
import { keepBatch } from "../hooks/writes.ts";
import { callContext, type Runtime } from "../runtime.ts";
import { ASK_TOGETHER } from "../content/command-names.ts";
import { ranTogether } from "./run-together.ts";

const DESCRIPTION =
  "Request one approval for related changes. List exact commands and inputs in order. On Allow, or at once if the person already asked for each, Dipper runs them in sequence and reports each result. Run on their own changes that can't be undone, access or visibility changes, external actions, warehouse tabs (show samples), and load.history.extend and load.history.start for the same load. Use publish_cube_drafts for multiple model drafts or joins.";

export function askTogetherTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: ASK_TOGETHER,
    description: DESCRIPTION,
    parameters: TogetherInput,
    replay: "unsafe",
    execute: async ({ calls }, api, context) => {
      const as = await callContext(runtime, api, context);
      const asks = calls.map(({ command, input = {} }) => ({ command, input }));
      const problem =
        batchProblem(as, asks) ??
        (await selectionProblem(asks, api, personKey(as.person.email), context));
      if (problem !== undefined) {
        return failed(problem);
      }
      const together = await togetherQuestion(as, asks);
      if ("refused" in together) {
        return failed(together.refused);
      }
      const { question, own } = together;
      const changes = asks.map((ask, index) => ({ ...ask, question: own[index] ?? "" }));
      const ran = await ranTogether(
        runtime,
        { as, question: question.question, changes, asks },
        api,
        context,
      );
      if (ran !== undefined) {
        return ran;
      }
      await keepBatch(runtime, api, { asks, question }, context);
      return said(
        `Dipper asked the person once about these ${String(asks.length)} changes. End your turn now. If they allow it, Dipper makes each itself, one by one, and their answer arrives as their next message with each result. Don't run them yourself.`,
      );
    },
  });
}
