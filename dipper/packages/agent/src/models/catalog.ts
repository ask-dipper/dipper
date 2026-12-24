// What Dipper knows of AI models, for the ai.* commands (@dipper/core's AiCatalog): the ones pi-ai
// lists, and one tiny question to try a model with the settings and keys as they are now.
import type { AiCatalog, AiModel, AiTrial } from "@dipper/core";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import type { ModelRef } from "@earendil-works/pi-durable";
import type { HostUse } from "../usage/host-use.ts";
import { totalsOf } from "../usage/spending.ts";
import { modelRef } from "./model-ref.ts";

interface CatalogParts {
  /** pi-ai's own models. */
  readonly base: Models;
  /** The models as the workspace set them, which a trial runs on. */
  readonly models: Models;
  readonly refresh: () => Promise<void>;
  readonly ready: (model: ModelRef) => Promise<boolean>;
  /** Says whether a trial ran on the server's own key. */
  readonly during: HostUse["during"];
  readonly pinnedModel?: string | undefined;
  readonly onAlert?: AiCatalog["alert"] | undefined;
}

function described(model: Model<Api>): AiModel {
  const { input, output, cacheRead, cacheWrite } = model.cost;
  return {
    model: `${model.provider}/${model.id}`,
    name: model.name,
    contextWindow: model.contextWindow,
    maxOutput: model.maxTokens,
    images: model.input.includes("image"),
    reasoning: model.reasoning,
    price: { input, output, cacheRead, cacheWrite },
    known: true,
  };
}

/** The model's version, such as 6.2 in gpt-6.2-sol or 5.5 in claude-opus-5-5, and not its date. */
function versionOf(id: string): number {
  const [, major, minor = "0"] =
    /(?<![\da-z])[a-z]{0,2}(\d{1,2})(?:[.p-](\d{1,2}))?(?!\d)/u.exec(id) ?? [];
  return major === undefined ? 0 : Number(major) * 100 + Number(minor);
}

/** Who made it, for a provider that serves many makers' models, such as openai in openai/gpt-6. */
const makerOf = (id: string): string => id.slice(0, id.lastIndexOf("/") + 1);

/** Each maker's newest first, and of one version the dearest, which is the most capable. */
function newestFirst(a: Model<Api>, b: Model<Api>): number {
  return (
    makerOf(a.id).localeCompare(makerOf(b.id)) ||
    versionOf(b.id) - versionOf(a.id) ||
    b.cost.output - a.cost.output ||
    a.id.localeCompare(b.id)
  );
}

const TRIAL_MS = 30_000;

/** Why a trial failed, by its HTTP status. The provider's own words may hold anything. */
const REASONS: Readonly<Record<string, string>> = {
  "400": "The provider refused the request, so this model may not work for chat.",
  "401": "The provider refused this key.",
  "402": "The provider says this account has no credit left.",
  "403": "The provider refused this key, or the key may not use this model.",
  "404": "The provider has no model of this name at this address.",
  "429": "The provider says there were too many requests, or the account has no credit left.",
};

function reasonFor(message: string | undefined): string {
  const [, status = ""] = /^\D{0,60}([45]\d\d)\b/u.exec(message ?? "") ?? [];
  return (
    REASONS[status] ??
    (status.startsWith("5")
      ? "The provider had a problem of its own. Try again shortly."
      : "The provider gave no answer. Check its address, and that it is running.")
  );
}

/** Asks the model for one word. Its answer isn't read, only that it gave one. */
async function ask(
  { models, during }: Pick<CatalogParts, "models" | "during">,
  model: Model<Api>,
  signal?: AbortSignal,
): Promise<AiTrial> {
  const timeout = AbortSignal.timeout(TRIAL_MS);
  const {
    value: reply,
    hostKey,
    refused,
  } = await during(async () =>
    models.completeSimple(
      model,
      { messages: [{ role: "user", content: "Reply with the word OK.", timestamp: Date.now() }] },
      {
        maxTokens: 256,
        maxRetries: 0,
        cacheRetention: "none",
        signal: signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
      },
    ),
  );
  const usage = totalsOf({ ...reply.usage, cost: calculateCost(model, reply.usage) });
  // A thinking model may use all it is allowed before it says anything, which still answers.
  if (reply.stopReason === "stop" || reply.stopReason === "length") {
    return { ok: true, usage, hostKey };
  }
  // Dipper itself may refuse the host's key, as a chat still running can use up its limit.
  const problem =
    refused ??
    (timeout.aborted ? "The model didn't answer in 30 seconds." : reasonFor(reply.errorMessage));
  return {
    ok: false,
    problem,
    ...(Object.values(usage).some((each) => each > 0) ? { usage, hostKey } : {}),
  };
}

/** What pi-ai lists of a model named as provider/model, with its price. */
export const findIn =
  (base: Models): AiCatalog["find"] =>
  (name) => {
    const { provider, modelId } = modelRef(name);
    const model = base.getModel(provider, modelId);
    return model === undefined ? undefined : described(model);
  };

export function aiCatalog(parts: CatalogParts): AiCatalog {
  const { base, models, refresh, ready, pinnedModel, onAlert } = parts;
  return {
    known: (provider) =>
      base
        .getModels(provider)
        // pi-ai lists a model for spoken conversations among the ones for chat.
        .filter(({ id }) => !id.includes("realtime"))
        .toSorted(newestFirst)
        .map(described),
    find: findIn(base),
    test: async (name, signal) => {
      await refresh();
      const ref = modelRef(name);
      const model = models.getModel(ref.provider, ref.modelId);
      if (model === undefined) {
        return { ok: false, problem: "Dipper doesn't know this model yet. Choose it first." };
      }
      return (await ready(ref))
        ? ask(parts, model, signal)
        : { ok: false, problem: "This model's provider has no key Dipper can use." };
    },
    ...(pinnedModel === undefined ? {} : { pinnedModel }),
    ...(onAlert === undefined ? {} : { alert: onAlert }),
  };
}
