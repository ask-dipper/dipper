// Thinking level support for conversations: supported levels from pi-ai, clamping defaults to the
// model, and changing a conversation's level.
import type { ThinkingLevel } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { Conversation, ModelRef } from "@earendil-works/pi-durable";
import type { ThinkingOptions } from "../browser.ts";

const context = BACKGROUND_CONTEXT;

export class ThinkingLevelRefused extends Error {
  constructor(level: ThinkingLevel, supported: readonly ThinkingLevel[]) {
    super(
      `Thinking level "${level}" isn't supported by this model (supported: ${supported.join(", ")}).`,
    );
    this.name = "ThinkingLevelRefused";
  }
}

/** The thinking levels the model supports, or `["off"]` when the model isn't in pi-ai's catalog. */
function thinkingLevelsOf(models: Models, ref: ModelRef | undefined): readonly ThinkingLevel[] {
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

/** What a chat client needs to offer a thinking picker, or undefined when the model has no choice. */
export function thinkingOptionsOf(
  models: Models,
  ref: ModelRef,
  requested: ThinkingLevel,
): ThinkingOptions | undefined {
  const levels = thinkingLevelsOf(models, ref);
  if (levels.length <= 1) {
    return undefined;
  }
  return { default: defaultThinkingOf(models, ref, requested), levels: [...levels] };
}

/** Checks that the level is supported by the model, returning it or throwing ThinkingLevelRefused. */
export function checkThinkingLevel(
  models: Models,
  ref: ModelRef | undefined,
  level: ThinkingLevel,
): ThinkingLevel {
  const supported = thinkingLevelsOf(models, ref);
  if (!supported.includes(level)) {
    throw new ThinkingLevelRefused(level, supported);
  }
  return level;
}

/** Changes a conversation's thinking level, refusing levels its model doesn't support. */
export async function setConversationThinking(
  conversation: Conversation,
  models: Models,
  level: ThinkingLevel,
): Promise<void> {
  const { model } = await conversation.agent(context);
  const checked = checkThinkingLevel(models, model, level);
  await conversation.configure({ thinkingLevel: checked }, context);
}

/** A conversation's thinking level and supported levels, when its model supports more than one. */
export async function conversationThinking(
  conversation: Conversation,
  models: Models,
): Promise<
  { readonly thinking: ThinkingLevel; readonly thinkingLevels: ThinkingLevel[] } | undefined
> {
  const { model, thinkingLevel } = await conversation.agent(context);
  const levels = thinkingLevelsOf(models, model);
  if (levels.length <= 1) {
    return undefined;
  }
  return { thinking: thinkingLevel, thinkingLevels: [...levels] };
}
