// The `report_gap` tool (concept/chat.md#feedback): the agent notes a question the Cube
// model can't answer, and the gaps pass tells the workspace's developers in their Inbox. Only the
// agent has it: it isn't a command, so no person, CLI, or MCP client can add to the review list with
// it. It keeps what the Cube model lacks, in
// the agent's words, and none of the conversation's. A person who builds can add what is missing
// themselves, so for them it keeps nothing and tells the agent to offer the work.
import { builds, personKey, developersIn } from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type from "typebox";
import { said } from "../content/blocks.ts";
import { callContext, type GapReports, type Runtime } from "../runtime.ts";

const REPORT_GAP = "report_gap";

/** When to report, which the AI model reads with the tool. */
const GAP_DESCRIPTION = `Report missing metrics, dimensions or data to the workspace's developers only after checking with discover and a query where useful. Never report ambiguity (ask), lack of access or command errors. For developers and support, offer to build it instead. Explain what you couldn't answer and what you can.`;

const GapInput = Type.Object(
  {
    missing: Type.String({
      minLength: 1,
      maxLength: 300,
      description:
        "One original sentence naming only the missing metric, dimension or data. No quotes, names, figures or other conversation details.",
    }),
  },
  { additionalProperties: false },
);

const ANSWER = "Tell the person what you couldn't answer and what you can answer instead";

const REPORTED = `Dipper noted it for the developers on their team, who get it in their Inbox without who asked. ${ANSWER}, and that it is noted for their developers, who can add it.`;

/** The workspace has no developer of its own. */
const UNTOLD = `Nobody was told, because their workspace has no developer. ${ANSWER}, and that adding it takes a developer. Don't say anyone knows.`;

/** What the agent reads when the person builds: nothing was kept, and the work is theirs to ask for. */
const THEIRS_TO_BUILD =
  "Nothing was reported, because this person builds: they can add what is missing from this chat. Say what it takes in dbt and in the Cube model, and offer to do it now, with their say before anything is published. Don't say anyone was told.";

export function gapTool(runtime: Runtime, gaps: GapReports): ToolRegistration {
  return defineTool({
    name: REPORT_GAP,
    description: GAP_DESCRIPTION,
    parameters: GapInput,
    // The store keeps one gap per call, so a rerun is harmless.
    replay: "safe",
    execute: async (args, api, context) => {
      const { person } = await callContext(runtime, api, context);
      if (builds(person)) {
        return said(THEIRS_TO_BUILD);
      }
      const { feedback, now } = gaps;
      await feedback.reportGap({
        at: now().toISOString(),
        person: personKey(person.email),
        conversation: String(api.conversationId),
        call: api.callId,
        missing: args.missing.trim(),
      });
      const { repoDir } = await runtime.backend.personContext(person.email);
      // The gaps pass tells them, a minute later at most.
      return said((await developersIn(repoDir)).length > 0 ? REPORTED : UNTOLD);
    },
  });
}
