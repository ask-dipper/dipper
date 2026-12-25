// Thinking level support for conversations: supported levels from pi-ai, clamping defaults to the
// model, and changing a conversation's level.
import type { ThinkingLevel } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { Conversation, Harness, ModelRef } from "@earendil-works/pi-durable";
import { InfoDoc, type RoutingRecord } from "./docs.ts";

const context = BACKGROUND_CONTEXT;

/** The thinking levels the model supports, or `["off"]` when the model isn't in pi-ai's catalog. */
export function thinkingLevelsOf(
  models: Models,
  ref: ModelRef | undefined,
): readonly ThinkingLevel[] {
  const model = ref === undefined ? undefined : models.getModel(ref.provider, ref.modelId);
  return model === undefined ? ["off"] : getSupportedThinkingLevels(model);
}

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

export type AdjustThinkingResult =
  | { readonly ok: true; readonly level: ThinkingLevel }
  | { readonly ok: false; readonly reason: "unsupported" };

/** Adjusts thinking for the next steps of this run. */
export async function adjustConversationThinking(
  conversation: Conversation,
  models: Models,
  level: ThinkingLevel,
): Promise<AdjustThinkingResult> {
  const { model } = await conversation.agent(context);
  const levels = thinkingLevelsOf(models, model);
  if (model === undefined || levels.length <= 1) {
    return { ok: false, reason: "unsupported" };
  }
  const clamped = defaultThinkingOf(models, model, level);
  await conversation.configure({ thinkingLevel: clamped }, context);
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(InfoDoc, conversation.id);
    if (doc.routing !== undefined) {
      doc.routing.thinkingChanges = (doc.routing.thinkingChanges ?? 0) + 1;
    }
  }, context);
  return { ok: true, level: clamped };
}
