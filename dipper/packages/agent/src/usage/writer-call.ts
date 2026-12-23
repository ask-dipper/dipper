import { CommandError, type LedgerTotals } from "@dipper/core";
import type { Model, Models, UserMessage } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { textBlocks } from "../content/blocks.ts";
import type { HostUse } from "./host-use.ts";
import { totalsOf } from "./spending.ts";

export function writerModel(models: Models, name: string): Model<string> | undefined {
  const slash = name.indexOf("/");
  return slash < 1 ? undefined : models.getModel(name.slice(0, slash), name.slice(slash + 1));
}

/** No tools, retries, fallback or conversation. Even a failed reply can incur a charge. */
export async function writeOnce(
  { models, during }: { readonly models: Models; readonly during?: HostUse["during"] | undefined },
  model: Model<string>,
  request: { systemPrompt: string; content: UserMessage["content"]; maxTokens: number },
): Promise<{ text: string; usage: LedgerTotals; hostKey: boolean }> {
  const { systemPrompt, content, maxTokens } = request;
  const ask = async () =>
    models.completeSimple(
      model,
      { systemPrompt, messages: [{ role: "user", content, timestamp: Date.now() }] },
      { maxTokens, maxRetries: 0, cacheRetention: "none", signal: AbortSignal.timeout(30000) },
    );
  // Where nothing tells whose key a request used, it counts as the host's.
  const answered = during === undefined ? { value: await ask(), hostKey: true } : await during(ask);
  const { value: message, hostKey } = answered;
  if ("refused" in answered && !hostKey) {
    // It never went out: a chat still running used up the host's limit since it was checked.
    throw new CommandError("not_set_up", answered.refused);
  }
  const text = message.stopReason === "stop" ? textBlocks(message.content).join("\n") : "";
  const { usage } = message;
  const cost = calculateCost(model, usage);
  return { text, usage: totalsOf({ ...usage, cost }), hostKey };
}
