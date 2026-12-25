import { CommandError, type LedgerTotals } from "@dipper/core";
import type { AssistantMessage, Model, Models, Tool, UserMessage } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { textBlocks } from "../content/blocks.ts";
import type { HostUse } from "./host-use.ts";
import { totalsOf } from "./spending.ts";

export function writerModel(models: Models, name: string): Model<string> | undefined {
  const slash = name.indexOf("/");
  return slash < 1 ? undefined : models.getModel(name.slice(0, slash), name.slice(slash + 1));
}

interface Via {
  readonly models: Models;
  readonly during?: HostUse["during"] | undefined;
}

interface OneCall {
  readonly systemPrompt: string;
  readonly content: UserMessage["content"];
  readonly maxTokens: number;
  readonly signal: AbortSignal;
  /** The one tool the model is offered, which only shapes its answer. Nothing runs it. */
  readonly tool?: Tool;
}

interface Sent {
  readonly message: AssistantMessage;
  readonly usage: LedgerTotals;
  readonly hostKey: boolean;
}

/** No retries, fallback or conversation. Even a failed reply can incur a charge. */
export async function callOnce(
  { models, during }: Via,
  model: Model<string>,
  { systemPrompt, content, maxTokens, signal, tool }: OneCall,
): Promise<Sent | { readonly refused: string }> {
  const ask = async () =>
    models.completeSimple(
      model,
      {
        systemPrompt,
        messages: [{ role: "user", content, timestamp: Date.now() }],
        ...(tool === undefined ? {} : { tools: [tool] }),
      },
      { maxTokens, maxRetries: 0, cacheRetention: "none", signal },
    );
  // Where nothing tells whose key a request used, it counts as the host's.
  const answered = during === undefined ? { value: await ask(), hostKey: true } : await during(ask);
  const { value: message, hostKey } = answered;
  if ("refused" in answered && !hostKey) {
    // It never went out: a chat still running used up the host's limit since it was checked.
    return { refused: answered.refused };
  }
  const { usage } = message;
  const cost = calculateCost(model, usage);
  return { message, usage: totalsOf({ ...usage, cost }), hostKey };
}

/** One answer in words, or no words when it was cut off. */
export async function writeOnce(
  via: Via,
  model: Model<string>,
  request: Omit<OneCall, "signal" | "tool">,
): Promise<{ text: string; usage: LedgerTotals; hostKey: boolean }> {
  const sent = await callOnce(via, model, { ...request, signal: AbortSignal.timeout(30_000) });
  if ("refused" in sent) {
    throw new CommandError("not_set_up", sent.refused);
  }
  const { message, usage, hostKey } = sent;
  const text = message.stopReason === "stop" ? textBlocks(message.content).join("\n") : "";
  return { text, usage, hostKey };
}
