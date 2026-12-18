import type { LedgerTotals } from "@dipper/core";
import type { Model, Models, UserMessage } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { textBlocks } from "../content/blocks.ts";
import { totalsOf } from "./spending.ts";

export function writerModel(models: Models, name: string): Model<string> | undefined {
  const slash = name.indexOf("/");
  return slash < 1 ? undefined : models.getModel(name.slice(0, slash), name.slice(slash + 1));
}

/** No tools, retries, fallback or conversation. Even a failed reply can incur a charge. */
export async function writeOnce(
  models: Models,
  model: Model<string>,
  request: { systemPrompt: string; content: UserMessage["content"]; maxTokens: number },
): Promise<{ text: string; usage: LedgerTotals }> {
  const { systemPrompt, content, maxTokens } = request;
  const message = await models.completeSimple(
    model,
    { systemPrompt, messages: [{ role: "user", content, timestamp: Date.now() }] },
    { maxTokens, maxRetries: 0, cacheRetention: "none", signal: AbortSignal.timeout(30000) },
  );
  const text = message.stopReason === "stop" ? textBlocks(message.content).join("\n") : "";
  const { usage } = message;
  const cost = calculateCost(model, usage);
  return { text, usage: totalsOf({ ...usage, cost }) };
}
