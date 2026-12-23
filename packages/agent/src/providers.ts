// The AI providers an admin can connect in Settings (concept/models-and-usage.md#setting-up-chat):
// their models with list prices, whether a provider has a key, and one paid test of the connection.
import {
  AI_PROVIDER_IDS,
  type AiKeys,
  type AiProvider,
  type AiProviderId,
  type AiTestOutcome,
  type AiTestProblem,
  DEFAULT_PRIMARY_MODEL,
} from "@dipper/core";
import type { Api, AssistantMessage, Model, Models } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { lacksKey } from "./provider-key.ts";
import { NONE, totalsOf } from "./usage/spending.ts";
import { writerModel } from "./usage/writer-call.ts";

const TEST_SYSTEM = "This is a connection test. Reply with the single word OK.";
/** More than the test sends, as providers count tokens differently. */
const TEST_INPUT_TOKENS = 100;
/** Room for a model that always thinks. A reply cut off here still proves the connection. */
const TEST_OUTPUT_TOKENS = 64;
const TEST_TIMEOUT_MS = 30_000;

/** Where to start with each provider. One the installed catalog lacks is left out. */
const SUGGESTED: Partial<Record<AiProviderId, string>> = {
  openai: DEFAULT_PRIMARY_MODEL,
  anthropic: "anthropic/claude-sonnet-5-5",
  openrouter: "openrouter/anthropic/claude-sonnet-5.5",
};

/** Voice models and delayed batches can't hold a conversation. */
const NOT_FOR_CHAT = /realtime|:batch$/u;

export interface AiAccess {
  readonly providers: () => Promise<AiProvider[]>;
  readonly lacksKey: (model: string) => Promise<boolean>;
  readonly test: (model: string) => Promise<AiTestOutcome>;
}

function choices(models: Models, provider: AiProviderId): AiProvider["models"] {
  return models
    .getModels(provider)
    .filter(({ id, input }) => input.includes("text") && !NOT_FOR_CHAT.test(id))
    .map(({ id, name, cost }) => ({
      id: `${provider}/${id}`,
      name,
      inputUsd: cost.input,
      outputUsd: cost.output,
      testUsd: (cost.input * TEST_INPUT_TOKENS + cost.output * TEST_OUTPUT_TOKENS) / 1_000_000,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

async function keyOf(
  models: Models,
  keys: Pick<AiKeys, "note"> | undefined,
  provider: AiProviderId,
): Promise<AiProvider["key"]> {
  const note = await keys?.note(provider);
  if (note !== undefined) {
    return { source: "workspace", ...note };
  }
  return { source: (await models.checkAuth(provider)) === undefined ? "none" : "server" };
}

const KEY_WORDS = /\b(401|403)\b|api.key|unauthorized|authentication|permission/iu;
const LIMIT_WORDS = /\b(402|429)\b|quota|billing|credit|rate.limit/iu;
const MODEL_WORDS = /\b(400|404)\b|not.found|does not exist/iu;

/** The failure's category. The provider's own words can quote the key, so they stop here. */
function problemOf(message: AssistantMessage): AiTestProblem | undefined {
  if (message.stopReason === "stop" || message.stopReason === "length") {
    return undefined;
  }
  const said = message.errorMessage ?? "";
  // Limits first: a provider can report spent credit under a permission error.
  if (LIMIT_WORDS.test(said)) {
    return "limit";
  }
  if (KEY_WORDS.test(said)) {
    return "key_refused";
  }
  return MODEL_WORDS.test(said) ? "model_refused" : "unreachable";
}

async function testModel(models: Models, model: Model<Api>): Promise<AiTestOutcome> {
  if ((await models.checkAuth(model.provider)) === undefined) {
    return { problem: "no_key", usage: NONE };
  }
  const message = await models.completeSimple(
    model,
    {
      systemPrompt: TEST_SYSTEM,
      messages: [{ role: "user", content: "Reply OK.", timestamp: Date.now() }],
    },
    {
      maxTokens: TEST_OUTPUT_TOKENS,
      maxRetries: 0,
      cacheRetention: "none",
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    },
  );
  const { usage } = message;
  const problem = problemOf(message);
  return {
    ...(problem === undefined ? {} : { problem }),
    usage: totalsOf({ ...usage, cost: calculateCost(model, usage) }),
  };
}

export function aiAccess(models: Models, keys?: Pick<AiKeys, "note">): AiAccess {
  return {
    providers: async () =>
      Promise.all(
        AI_PROVIDER_IDS.map(async (id) => {
          const listed = choices(models, id);
          const suggested = listed.find((model) => model.id === SUGGESTED[id])?.id;
          return {
            id,
            name: models.getProvider(id)?.name ?? id,
            key: await keyOf(models, keys, id),
            models: listed,
            ...(suggested === undefined ? {} : { suggested }),
          };
        }),
      ),
    lacksKey: async (model) => lacksKey(models, model),
    test: async (name) => {
      const model = writerModel(models, name);
      return model === undefined
        ? { problem: "model_refused", usage: NONE }
        : testModel(models, model);
    },
  };
}
