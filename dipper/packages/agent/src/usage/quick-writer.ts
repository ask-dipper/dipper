import { escapeClosingTag, type QuickRequest, type QuickWriter } from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import { labeledText } from "../content/result-label.ts";
import type { HostUse } from "./host-use.ts";
import { callOnce, writerModel } from "./writer-call.ts";

/** The person's request, the data as untrusted text, and what was wrong the last time. */
function contentOf({ ask, source, data, problem }: QuickRequest): string {
  return [
    ...(ask === undefined ? [] : [`<request>\n${escapeClosingTag(ask, "request")}\n</request>`]),
    labeledText(source, data),
    ...(problem === undefined ? [] : [`Your last answer couldn't be used. ${problem}`]),
  ].join("\n");
}

export function quickWriter(
  models: Models,
  name: string,
  alert: QuickWriter["alert"],
  during: HostUse["during"] | undefined,
): QuickWriter {
  const model = writerModel(models, name);
  return {
    model: name,
    ...(alert ? { alert } : {}),
    ask: async (request) => {
      if (!model || !model.input.includes("text")) {
        return { refused: "The AI model for quick answers is unavailable." };
      }
      const { rules, answer, maxTokens, signal } = request;
      const sent = await callOnce({ models, during }, model, {
        systemPrompt: rules,
        content: contentOf(request),
        maxTokens,
        signal,
        tool: {
          name: "answer",
          description: "Gives your answer. Call it exactly once.",
          parameters: answer,
          constrainedSampling: { type: "json_schema", strict: "prefer" },
        },
      });
      if ("refused" in sent) {
        return sent;
      }
      const { message, usage, hostKey } = sent;
      if (message.stopReason !== "stop" && message.stopReason !== "toolUse") {
        return { failed: true, usage, hostKey };
      }
      const call = message.content.find((block) => block.type === "toolCall");
      return { value: call?.name === "answer" ? call.arguments : undefined, usage, hostKey };
    },
  };
}
