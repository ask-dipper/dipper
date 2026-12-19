// Thinking level support for conversations: supported levels from pi-ai, clamping defaults to the
// model, and changing a conversation's level.
import type { ThinkingLevel } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { Conversation, Harness, ModelRef } from "@earendil-works/pi-durable";
import type { ThinkingOptions } from "../browser.ts";
import { ThinkingLevelRefused } from "../errors.ts";
import { InfoDoc, type RoutingRecord } from "./docs.ts";

export { ThinkingLevelRefused };

const context = BACKGROUND_CONTEXT;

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

/** Changes a conversation's thinking level, refusing levels its model doesn't support, and pins it. */
export async function setConversationThinking(
  conversation: Conversation,
  models: Models,
  level: ThinkingLevel,
): Promise<void> {
  const { model } = await conversation.agent(context);
  const checked = checkThinkingLevel(models, model, level);
  await conversation.configure({ thinkingLevel: checked }, context);
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    info.thinkingPinned = true;
  }, context);
}

/** Resets an unpinned conversation's thinking level back to the default before a new user turn. */
export async function resetUnpinnedThinking(
  harness: Harness,
  conversation: Conversation,
  models: Models,
  defaults: Record<RoutingRecord["tier"], ThinkingLevel>,
): Promise<void> {
  const info = await harness.snapshot(InfoDoc, conversation.id, context);
  // Pre-deploy conversations have thinkingPinned === undefined; leave them untouched.
  if (info?.thinkingPinned !== false) {
    return;
  }
  const { model, thinkingLevel } = await conversation.agent(context);
  if (model === undefined) {
    return;
  }
  const target = defaultThinkingOf(models, model, defaults[info.routing?.tier ?? "primary"]);
  if (thinkingLevel !== target) {
    await conversation.configure({ thinkingLevel: target }, context);
  }
}

export type AdjustThinkingResult =
  | { readonly ok: true; readonly level: ThinkingLevel }
  | { readonly ok: false; readonly reason: "pinned" | "unsupported" };

/** Adjusts thinking for the next steps of this run, unless the person pinned a level in the UI. */
export async function adjustConversationThinking(
  harness: Harness,
  conversation: Conversation,
  models: Models,
  level: ThinkingLevel,
): Promise<AdjustThinkingResult> {
  const info = await harness.snapshot(InfoDoc, conversation.id, context);
  // As in resetUnpinnedThinking: a conversation from before pinning was recorded may hold the
  // person's own choice, and nothing would reset a change made here.
  if (info?.thinkingPinned !== false) {
    return { ok: false, reason: "pinned" };
  }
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

/** A conversation's thinking level and supported levels, when its model supports more than one. */
export async function conversationThinking(
  conversation: Conversation,
  models: Models,
  showModel: boolean,
): Promise<{
  readonly model?: string;
  readonly thinking?: ThinkingLevel;
  readonly thinkingLevels?: ThinkingLevel[];
}> {
  const { model, thinkingLevel } = await conversation.agent(context);
  const levels = thinkingLevelsOf(models, model);
  return {
    ...(showModel && model ? { model: model.modelId } : {}),
    ...(levels.length > 1 ? { thinking: thinkingLevel, thinkingLevels: [...levels] } : {}),
  };
}
