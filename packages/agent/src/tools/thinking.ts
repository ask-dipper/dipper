// The `set_thinking` tool: lets the agent raise or lower its own thinking depth for the next
// steps of the current run. Resets automatically to the default on the next user turn unless
// the person pinned a thinking level in the UI.
import { ThinkingLevel } from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type from "typebox";
import { adjustConversationThinking } from "../conversations/thinking.ts";
import type { Runtime } from "../runtime.ts";

const SET_THINKING = "set_thinking";

const SET_THINKING_DESCRIPTION =
  "Adjust your thinking depth for the next steps of this turn when a task turns out to need deeper reasoning (such as complex SQL, dbt/Cube modeling, or debugging a failed query) or less. Resets automatically to the default on the next user message unless the person picked a level themselves.";

const SetThinkingInput = Type.Object(
  {
    level: ThinkingLevel,
    reason: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 200,
        description: "Brief note on why you are raising or lowering thinking depth.",
      }),
    ),
  },
  { additionalProperties: false },
);

export function thinkingTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: SET_THINKING,
    description: SET_THINKING_DESCRIPTION,
    parameters: SetThinkingInput,
    replay: "safe",
    execute: async (args, api, context) => {
      const harness = runtime.harness();
      const conversation = await harness.conversation(api.conversationId, context);
      if (conversation === undefined) {
        return { output: [{ type: "text", text: "Conversation was not found." }] };
      }
      const result = await adjustConversationThinking(
        harness,
        conversation,
        api.models,
        args.level,
      );
      if (!result.ok) {
        const text =
          result.reason === "pinned"
            ? "The person explicitly chose their thinking level for this conversation, so it was left unchanged."
            : "This model does not support changing thinking levels.";
        return { output: [{ type: "text", text }] };
      }
      return {
        output: [
          {
            type: "text",
            text: `Thinking level set to ${result.level} for the next steps of this turn.`,
          },
        ],
      };
    },
  });
}
