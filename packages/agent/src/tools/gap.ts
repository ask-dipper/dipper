// The `report_gap` tool (concept/chat.md#feedback): the agent tells the Dipper team about a
// question the Cube model can't answer. Only the agent has it: it isn't a command, so no person,
// CLI, or MCP client can add to the review list with it. It keeps what the Cube model lacks, in
// the agent's words, and none of the conversation's. A person who builds can add what is missing
// themselves, so for them it keeps nothing and tells the agent to offer the work.
import { builds, personKey } from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type from "typebox";
import { callContext, type GapReports, type Runtime } from "../runtime.ts";

const REPORT_GAP = "report_gap";

/** When to report, which the AI model reads with the tool. */
export const GAP_DESCRIPTION = `Tells the Dipper team that the Cube model can't answer the person's question, so they can add what is missing. Use it once you have looked (discover, and a query where one helps) and found no metric, dimension, or data that answers. Don't use it for a question that is unclear (ask instead), for one the person may not see, or for a failed command. Don't use it when the person is a developer or Dipper's support account: they can add what is missing, so offer to do it with them. Then tell the person plainly what you couldn't answer and what you can answer instead.`;

const GapInput = Type.Object(
  {
    missing: Type.String({
      minLength: 1,
      maxLength: 300,
      description:
        'What the Cube model lacks, in a sentence of your own, such as "No measure for returns by reason." Name the metric, dimension, or data. Don\'t quote the person, and leave out names, figures, and anything else from the conversation.',
    }),
  },
  { additionalProperties: false },
);

const REPORTED =
  "Dipper noted it for its team. Tell the person what you couldn't answer and what you can answer instead, and that a developer on their own team can add it.";

/** What the agent reads when the person builds: nothing was kept, and the work is theirs to ask for. */
const THEIRS_TO_BUILD =
  "Nothing was reported, because this person builds: they can add what is missing from this chat. Say what it takes in dbt and in the Cube model, and offer to do it now, with their say before anything is published. Don't say the Dipper team was told.";

export function gapTool(runtime: Runtime, gaps: GapReports | undefined): ToolRegistration {
  return defineTool({
    name: REPORT_GAP,
    description: GAP_DESCRIPTION,
    parameters: GapInput,
    // The store keeps one gap per call, so a rerun is harmless.
    replay: "safe",
    execute: async (args, api, context) => {
      const { person } = await callContext(runtime, api, context);
      if (builds(person) || gaps === undefined) {
        return { output: [{ type: "text", text: THEIRS_TO_BUILD }] };
      }
      const { feedback, now } = gaps;
      await feedback.reportGap({
        at: now().toISOString(),
        person: personKey(person.email),
        conversation: String(api.conversationId),
        call: api.callId,
        missing: args.missing.trim(),
      });
      return { output: [{ type: "text", text: REPORTED }] };
    },
  });
}
