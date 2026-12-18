// Turn-1 binary model routing (fast vs. primary) using TypeSafe's Jev decision model.
// Runs at most once per conversation so mid-thread prompt caching stays intact.
import type { Decider, YesNo } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import type { Conversation, Harness, ModelRef } from "@earendil-works/pi-durable";
import { MOST_CHARACTERS } from "../hooks/judge.ts";
import { InfoDoc, type RoutingRecord } from "./docs.ts";
import { defaultThinkingOf } from "./thinking.ts";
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
  readonly random?: () => number;
}

export interface RouteInput {
  readonly text: string;
  readonly hasAttachments?: boolean;
  readonly role?: string;
}

export interface RouteDecision {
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

/** Decides whether Turn 1 stays on the primary model or routes to the fast model. Never throws. */
export async function routeTurnOne(
  config: ModelRouterConfig,
  input: RouteInput,
  signal?: AbortSignal,
): Promise<RouteDecision> {
  const roll = (config.random ?? Math.random)();
  if (roll >= config.sampleRate) {
    return { record: primaryRecord(config, { cohort: "control" }) };
  }
  const trimmed = input.text.trim();
  if (trimmed === "" || trimmed.length > MOST_CHARACTERS) {
    return { record: primaryRecord(config, { cohort: "routed", fallback: true }) };
  }
  const state = {
    person_message: trimmed,
    has_attachments: input.hasAttachments === true,
    ...(input.role === undefined ? {} : { person_role: input.role }),
  };
  const decided = await config.decide({ state, questions: ROUTER_QUESTIONS }, signal);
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
    record: {
      cohort: "routed",
      tier: "fast",
      model: config.fastName,
      baselineModel: config.primaryName,
      probability,
    },
  };
}

const context = BACKGROUND_CONTEXT;

/**
 * Routes a conversation on its first message if routing is configured and hasn't run yet.
 * Commits the routing record onto InfoDoc so later turns skip routing and traces can read it.
 */
export async function applyTurnOneRouting(
  harness: Harness,
  conversation: Conversation,
  models: Models,
  defaultThinking: ThinkingLevel,
  router: ModelRouterConfig | undefined,
  input: RouteInput,
): Promise<RoutingRecord | undefined> {
  if (router === undefined) {
    return undefined;
  }
  const existing = await harness.snapshot(InfoDoc, conversation.id, context);
  if (existing?.routing !== undefined) {
    return existing.routing;
  }
  const decision = await routeTurnOne(router, input);
  if (decision.model !== undefined) {
    const pinned = existing?.thinkingPinned === true;
    const thinkingLevel = pinned
      ? undefined
      : defaultThinkingOf(models, decision.model, defaultThinking);
    await conversation.configure(
      {
        model: decision.model,
        ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
      },
      context,
    );
  }
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    info.routing ??= decision.record;
  }, context);
  return decision.record;
}
