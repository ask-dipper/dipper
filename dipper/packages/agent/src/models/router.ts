// Turn-1 binary model routing (fast vs. primary) using TypeSafe's Jev decision model.
// Runs at most once per conversation so mid-thread prompt caching stays intact.
import type { Decider, YesNo } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import type { Conversation, Harness, ModelRef } from "@earendil-works/pi-durable";
import { MOST_CHARACTERS } from "../hooks/judge.ts";
import { InfoDoc, type RoutingRecord } from "../conversations/docs.ts";
import { defaultThinkingOf } from "../conversations/thinking.ts";
import type { ThinkingLevel } from "@dipper/core";

export const DEFAULT_ROUTER_SAMPLE_RATE = 1;
export const DEFAULT_ROUTER_THRESHOLD = 0.5;

export interface ModelRouterConfig {
  readonly fast: ModelRef;
  readonly fastName: string;
  readonly primaryName: string;
  readonly sampleRate: number;
  readonly threshold: number;
  readonly decide: Decider;
  readonly report: (error: unknown) => void;
  /** Whether the fast model would run on a host's AI key that has nothing left to spend. */
  readonly fastUsedUp?: () => Promise<boolean>;
  /** Only the fast model can answer: the regular one's host key has nothing left to spend. */
  readonly onlyFast?: boolean;
}

interface RouteInput {
  readonly text: string;
  readonly hasAttachments: boolean;
  readonly hasImages: boolean;
  readonly role: string;
}

interface RouteDecision {
  readonly model?: ModelRef;
  readonly record: RoutingRecord;
}

const ROUTER_QUESTIONS: Readonly<Record<string, YesNo>> = {
  needs_frontier: {
    instructions:
      "Does `person_message` ask for complex or high-stakes analytical, modeling, or engineering work that benefits from a frontier AI model, rather than a quick lookup or simple question?",
    yes: "Building or editing dbt models, Cube schemas, SQL, apps, routines, or alerts; multi-step root-cause or cohort analysis; debugging failures; or open-ended strategy questions.",
    no: "A straightforward single-metric lookup, quick status check, simple factual question, greeting, or short clarification.",
  },
};

function primaryRecord(
  config: ModelRouterConfig,
  extra: Pick<RoutingRecord, "cohort" | "probability" | "fallback">,
): RoutingRecord {
  return {
    ...extra,
    tier: "primary",
    model: config.primaryName,
    baselineModel: config.primaryName,
  };
}

function fastRecord(config: ModelRouterConfig): RoutingRecord {
  return {
    cohort: "routed",
    tier: "fast",
    model: config.fastName,
    baselineModel: config.primaryName,
  };
}

/** Whether the message rules the fast model out before anything is asked. */
const staysOnPrimary = (trimmed: string, unseenImages: boolean): boolean =>
  trimmed === "" || trimmed.length > MOST_CHARACTERS || unseenImages;

/** Decides whether Turn 1 stays on the primary model or routes to the fast model. Never throws. */
async function routeTurnOne(
  config: ModelRouterConfig,
  input: RouteInput,
  fastSeesImages: boolean,
): Promise<RouteDecision> {
  if (Math.random() >= config.sampleRate) {
    return { record: primaryRecord(config, { cohort: "control" }) };
  }
  const trimmed = input.text.trim();
  if (
    staysOnPrimary(trimmed, input.hasImages && !fastSeesImages) ||
    (await config.fastUsedUp?.()) === true
  ) {
    return { record: primaryRecord(config, { cohort: "routed", fallback: true }) };
  }
  const state = {
    person_message: trimmed,
    has_attachments: input.hasAttachments,
    person_role: input.role,
  };
  const decided = await config.decide({ state, questions: ROUTER_QUESTIONS });
  if (!decided.ok) {
    config.report(
      new Error(
        `TypeSafe gave no routing decision (${decided.reason}), so the chat stayed on the primary model.`,
      ),
    );
    return { record: primaryRecord(config, { cohort: "routed", fallback: true }) };
  }
  const probability = decided.probabilities["needs_frontier"] ?? 1;
  if (probability >= config.threshold) {
    return { record: primaryRecord(config, { cohort: "routed", probability }) };
  }
  return {
    model: config.fast,
    record: { ...fastRecord(config), probability },
  };
}

const context = BACKGROUND_CONTEXT;

async function saveRouting(conversation: Conversation, record: RoutingRecord): Promise<void> {
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    info.routing ??= record;
  }, context);
}

async function hasPriorEntries(harness: Harness, conversation: Conversation): Promise<boolean> {
  return harness.commit(
    async (tx) => (await tx.scanEntries({ conversationId: conversation.id }, 1)).items.length > 0,
    context,
  );
}

async function configureRoutedModel(
  conversation: Conversation,
  models: Models,
  model: ModelRef,
  pinned: boolean,
  defaultThinking: ThinkingLevel,
): Promise<void> {
  const thinkingLevel = pinned ? undefined : defaultThinkingOf(models, model, defaultThinking);
  await conversation.configure(
    { model, ...(thinkingLevel === undefined ? {} : { thinkingLevel }) },
    context,
  );
}

/** Whether the conversation can still be routed: it holds nothing, and no decision was made. */
export async function awaitsRouting(
  harness: Harness,
  conversation: Conversation,
): Promise<boolean> {
  const info = await harness.snapshot(InfoDoc, conversation.id, context);
  return info?.routing === undefined && !(await hasPriorEntries(harness, conversation));
}

/**
 * Routes a conversation on its first message if routing hasn't run yet.
 * Commits the routing record onto InfoDoc so later turns skip routing and traces can read it.
 */
export async function applyTurnOneRouting(
  harness: Harness,
  conversation: Conversation,
  models: Models,
  defaultThinking: ThinkingLevel,
  router: ModelRouterConfig,
  input: RouteInput,
): Promise<RoutingRecord> {
  const existing = await harness.snapshot(InfoDoc, conversation.id, context);
  if (existing?.routing !== undefined) {
    return existing.routing;
  }
  if (await hasPriorEntries(harness, conversation)) {
    const control = primaryRecord(router, { cohort: "control" });
    await saveRouting(conversation, control);
    return control;
  }
  const fastSeesImages =
    models.getModel(router.fast.provider, router.fast.modelId)?.input.includes("image") ?? false;
  const decision: RouteDecision =
    router.onlyFast === true
      ? { model: router.fast, record: { ...fastRecord(router), fallback: true } }
      : await routeTurnOne(router, input, fastSeesImages);
  if (decision.model !== undefined) {
    await configureRoutedModel(
      conversation,
      models,
      decision.model,
      existing?.thinkingPinned === true,
      defaultThinking,
    );
  }
  await saveRouting(conversation, decision.record);
  return decision.record;
}
