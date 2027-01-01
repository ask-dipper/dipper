// Thinking level support for conversations: clamping defaults to the model, and changing a
// conversation's level.
import type { ThinkingLevel } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { clampThinkingLevel } from "@earendil-works/pi-ai/models";
import type { Conversation, Harness, ModelRef } from "@earendil-works/pi-durable";
import { InfoDoc, type RoutingRecord } from "./docs.ts";

const context = BACKGROUND_CONTEXT;

/** Clamps a requested thinking level to the closest level the model supports. */
export function defaultThinkingOf(
  models: Models,
  ref: ModelRef,
  requested: ThinkingLevel,
): ThinkingLevel {
  const model = models.getModel(ref.provider, ref.modelId);
  return model === undefined ? "off" : clampThinkingLevel(model, requested);
}

/** Resets a conversation's thinking level back to the default before a new user turn. */
export async function resetThinking(
  harness: Harness,
  conversation: Conversation,
  models: Models,
  defaults: Record<RoutingRecord["tier"], ThinkingLevel>,
): Promise<void> {
  const info = await harness.snapshot(InfoDoc, conversation.id, context);
  const { model, thinkingLevel } = await conversation.agent(context);
  if (model === undefined) {
    return;
  }
  const target = defaultThinkingOf(models, model, defaults[info?.routing?.tier ?? "primary"]);
  if (thinkingLevel !== target) {
    await conversation.configure({ thinkingLevel: target }, context);
  }
}
