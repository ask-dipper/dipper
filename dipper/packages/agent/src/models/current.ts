// What the agent works out from its AI settings: the model as Pi Durable takes it, what the model
// reads, and its thinking levels. Worked out again only when the settings are others.
import { DEFAULT_THINKING_LEVEL, type SummaryWriter, type ThinkingLevel } from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import type { ModelRef } from "@earendil-works/pi-durable";
import type { ThinkingOptions } from "../browser.ts";
import type { RoutingRecord } from "../conversations/docs.ts";
import {
  DEFAULT_ROUTER_SAMPLE_RATE,
  DEFAULT_ROUTER_THRESHOLD,
  type ModelRouterConfig,
} from "../conversations/router.ts";
import { defaultThinkingOf, thinkingOptionsOf } from "../conversations/thinking.ts";
import type { Judge } from "../hooks/judge.ts";
import { inboxWriter } from "../usage/inbox-writer.ts";
import { summaryWriter } from "../usage/summary-writer.ts";
import type { LiveSettings, ModelSettings } from "./live-settings.ts";
import { modelRef } from "./model-ref.ts";

export interface CurrentModels {
  /** The model new conversations run on. */
  readonly model: ModelRef;
  /** Whether that model reads images. One Pi's catalog doesn't know counts as reading none. */
  readonly seesImages: boolean;
  /** The thinking level a new conversation starts at, which its model has. */
  readonly startThinking: ThinkingLevel;
  /** The requested default thinking level for unpinned conversations. */
  readonly requestedThinking: Record<RoutingRecord["tier"], ThinkingLevel>;
  /** The default thinking level and choices for new conversations, if the model has any. */
  readonly thinking: ThinkingOptions | undefined;
  /** Optional Turn-1 binary model router. */
  readonly router: ModelRouterConfig | undefined;
  readonly judge: Judge | undefined;
  readonly inboxWriter: ReturnType<typeof inboxWriter>;
  readonly summaryWriter: SummaryWriter | undefined;
}

/** Whether the model reads images. */
export function readsImages(models: Models, { provider, modelId }: ModelRef): boolean {
  return models.getModel(provider, modelId)?.input.includes("image") ?? false;
}

function routerOf(
  { router, model }: ModelSettings,
  report: (error: unknown) => void,
): ModelRouterConfig | undefined {
  if (router === undefined) {
    return undefined;
  }
  return {
    fast: modelRef(router.fast),
    fastName: router.fast,
    primaryName: model,
    sampleRate: router.sampleRate ?? DEFAULT_ROUTER_SAMPLE_RATE,
    threshold: router.threshold ?? DEFAULT_ROUTER_THRESHOLD,
    decide: router.decide,
    report,
    ...(router.random === undefined ? {} : { random: router.random }),
  };
}

/** Reads the settings as they are now, worked out. */
export function currentModels(
  live: Pick<LiveSettings, "now" | "hostKeys">,
  models: Models,
  {
    onAlert,
    report,
  }: {
    readonly onAlert: SummaryWriter["alert"];
    readonly report: (error: unknown) => void;
  },
): () => CurrentModels {
  const workOut = (settings: ModelSettings): CurrentModels => {
    const model = modelRef(settings.model);
    const primary = settings.thinking ?? DEFAULT_THINKING_LEVEL;
    return {
      model,
      seesImages: readsImages(models, model),
      startThinking: defaultThinkingOf(models, model, primary),
      requestedThinking: { primary, fast: settings.fastThinking ?? primary },
      thinking: thinkingOptionsOf(models, model, primary),
      router: routerOf(settings, report),
      judge: settings.judge,
      inboxWriter: inboxWriter(
        models,
        settings.summaryModel ?? settings.model,
        onAlert,
        live.hostKeys?.use.during,
      ),
      summaryWriter:
        settings.summaryModel === undefined
          ? undefined
          : summaryWriter(models, settings.summaryModel, {
              alert: onAlert,
              during: live.hostKeys?.use.during,
            }),
    };
  };
  let from = live.now();
  let current = workOut(from);
  return () => {
    const settings = live.now();
    if (settings !== from) {
      current = workOut(settings);
      from = settings;
    }
    return current;
  };
}
