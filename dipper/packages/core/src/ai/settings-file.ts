// The AI part of dipper.config.yaml: `ai_providers`, the providers and addresses admins chose, and
// `models`, which model has which role (concept/models-and-usage.md). client-config/file.ts reads
// the file. No key is ever in it: keys.ts keeps those.
import Type, { type Static } from "typebox";
import { ThinkingLevel } from "./thinking.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { parseBaseUrl } from "./base-url.ts";
import { aiPreset, RESERVED_PROVIDERS, AiApi } from "../ai-presets.ts";
import {
  AiModelDetails,
  AiModelName,
  AiPrice,
  ProviderId,
  type AiModel,
  type ChatOffReason,
} from "./schemas.ts";

/** The regular model when the workspace leaves `models.primary` unset. */
export const DEFAULT_PRIMARY_MODEL = "openai/gpt-6.2-sol";

/** The fast model, for routing and dashboard summaries, when `models.fast` is unset. */
export const DEFAULT_FAST_MODEL = "openai/gpt-6-luna";

const { name, contextWindow, maxOutput, images, reasoning } = AiModelDetails.properties;
const { input, output, cacheRead, cacheWrite } = AiPrice.properties;

/** A model Dipper's own catalog doesn't know, saved when an admin chose it. */
const ModelEntry = Type.Object(
  {
    id: Type.String({
      pattern: "^\\S+$",
      maxLength: 160,
      description: "The model's name at the provider, such as acme-large.",
    }),
    name,
    context_window: contextWindow,
    max_output: maxOutput,
    images,
    reasoning,
    price: Type.Object(
      { input, output, cache_read: cacheRead, cache_write: cacheWrite },
      { ...strict, description: "US dollars per million tokens. Limits count spend with it." },
    ),
  },
  strict,
);

const ProviderEntry = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
    api: Type.Optional(AiApi),
    base_url: Type.Optional(Type.String({ maxLength: 500 })),
    keyless: Type.Optional(Type.Boolean()),
    models: Type.Optional(Type.Array(ModelEntry)),
  },
  strict,
);

export const AiProvidersFile = Type.Record(ProviderId, ProviderEntry, {
  additionalProperties: false,
  description:
    "AI providers beside the ones Dipper comes with, by ID, and other addresses for those. Keys are never here.",
});

export const ModelsFile = Type.Object(
  {
    enabled: Type.Optional(
      Type.Boolean({ description: "False: an admin turned chat off. Left out, chat is on." }),
    ),
    primary: Type.Optional(AiModelName),
    fast: Type.Optional(AiModelName),
    fallback: Type.Optional(AiModelName),
    overview: Type.Optional(Type.String()),
    thinking: Type.Optional(ThinkingLevel),
    fast_thinking: Type.Optional(ThinkingLevel),
    router: Type.Optional(
      Type.Object(
        {
          sample_rate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
          threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
        },
        {
          additionalProperties: false,
          description:
            "Turn-1 binary model routing settings: fraction of conversations routed (0..1), where 0 turns routing off, and Jev probability threshold for routing to the primary model (0..1).",
        },
      ),
    ),
  },
  {
    description:
      "The AI models the in-app agent runs on: the primary, an optional fast model for Turn-1 routing, one for failures, and their default thinking levels.",
  },
);

/** A model saved in the config, with what Dipper needs to run it and count its cost. */
export interface ConfiguredModel extends AiModelDetails {
  readonly id: string;
}

/** What the config says of one provider. `baseUrl` and `api` are both set for a custom one. */
export interface AiProviderSettings {
  readonly name?: string;
  readonly api?: AiApi;
  readonly baseUrl?: string;
  readonly keyless?: true;
  readonly models: readonly ConfiguredModel[];
}

export type AiProvidersSettings = Readonly<Record<string, AiProviderSettings>>;

/** The in-app agent's AI models, from `models` in the file. */
export interface ClientModels {
  /** False once an admin turned chat off. Nothing else here changes with it. */
  readonly enabled?: boolean;
  readonly primary: string;
  readonly fast?: string;
  readonly fallback?: string;
  readonly overview?: string;
  readonly thinking?: ThinkingLevel;
  readonly fastThinking?: ThinkingLevel;
  readonly router?: {
    readonly sampleRate?: number;
    readonly threshold?: number;
  };
}

function invalid(where: string, message: string, cause?: unknown): never {
  throw new Error(`dipper.config.yaml is invalid: ai_providers.${where}: ${message}`, { cause });
}

function baseUrlOf(id: string, text: string): string {
  try {
    return parseBaseUrl(text);
  } catch (error) {
    if (error instanceof CommandError) {
      return invalid(`${id}.base_url`, error.message, error);
    }
    throw error;
  }
}

function modelOf({
  context_window: contextWindowOf,
  max_output: maxOutputOf,
  price: { cache_read: cacheReadOf, cache_write: cacheWriteOf, ...price },
  ...rest
}: Static<typeof ModelEntry>): ConfiguredModel {
  return {
    ...rest,
    ...(contextWindowOf === undefined ? {} : { contextWindow: contextWindowOf }),
    ...(maxOutputOf === undefined ? {} : { maxOutput: maxOutputOf }),
    price: {
      ...price,
      ...(cacheReadOf === undefined ? {} : { cacheRead: cacheReadOf }),
      ...(cacheWriteOf === undefined ? {} : { cacheWrite: cacheWriteOf }),
    },
  };
}

function modelsIn(id: string, entry: Static<typeof ProviderEntry>): ConfiguredModel[] {
  const models = (entry.models ?? []).map(modelOf);
  const ids = models.map((model) => model.id);
  const twice = ids.find((each, index) => ids.indexOf(each) !== index);
  return twice === undefined ? models : invalid(`${id}.models`, `${twice} is there twice.`);
}

/** Refuses an entry that says too much of a built-in provider, or too little of a custom one. */
function checkEntry(id: string, entry: Static<typeof ProviderEntry>): void {
  if (aiPreset(id) !== undefined) {
    if (entry.api !== undefined || entry.name !== undefined || entry.keyless !== undefined) {
      invalid(id, "Dipper comes with this provider, so only base_url and models can be set.");
    }
  } else if (RESERVED_PROVIDERS.has(id)) {
    invalid(id, "This name belongs to another provider. Choose a different one.");
  } else if (entry.api === undefined || entry.base_url === undefined) {
    invalid(id, "Set api and base_url for a provider Dipper doesn't come with.");
  }
}

function providerOf(id: string, entry: Static<typeof ProviderEntry>): AiProviderSettings {
  checkEntry(id, entry);
  return {
    ...(entry.name === undefined ? {} : { name: entry.name }),
    ...(entry.api === undefined ? {} : { api: entry.api }),
    ...(entry.base_url === undefined ? {} : { baseUrl: baseUrlOf(id, entry.base_url) }),
    ...(entry.keyless === true ? { keyless: true } : {}),
    models: modelsIn(id, entry),
  };
}

/** The file's `ai_providers`. Throws an error naming the entry for one that can't work. */
export function aiProvidersOf(
  file: Static<typeof AiProvidersFile> | undefined,
): AiProvidersSettings {
  return Object.fromEntries(
    Object.entries(file ?? {}).map(([id, entry]) => [id, providerOf(id, entry)]),
  );
}

/** Maps `models` from dipper.config.yaml, normalizing snake_case router keys. */
export function modelsOf(models: Static<typeof ModelsFile> | undefined): ClientModels | undefined {
  if (models === undefined) {
    return undefined;
  }
  const { router, primary = DEFAULT_PRIMARY_MODEL, fast_thinking: fastThinking, ...rest } = models;
  const settings = { primary, ...rest, ...(fastThinking === undefined ? {} : { fastThinking }) };
  if (router === undefined) {
    return settings;
  }
  return {
    ...settings,
    router: {
      ...(router.sample_rate === undefined ? {} : { sampleRate: router.sample_rate }),
      ...(router.threshold === undefined ? {} : { threshold: router.threshold }),
    },
  };
}

/** What Dipper answers in place of a chat, a routine, or anything else that needs its AI. */
export const CHAT_OFF: Readonly<Record<ChatOffReason, string>> = {
  not_set_up:
    "Chat isn't set up. An admin can choose its AI model in Settings, under AI and API keys.",
  off: "An admin turned AI chat off. An admin can turn it on again in Settings, under AI and API keys.",
};

/** Why there is no chat, if there is none. A model the server was started with always answers. */
export function chatOffReason(
  models: ClientModels | undefined,
  pinnedModel: string | undefined,
): ChatOffReason | undefined {
  if (pinnedModel !== undefined) {
    return undefined;
  }
  if (models === undefined) {
    return "not_set_up";
  }
  return models.enabled === false ? "off" : undefined;
}

/** Whether simple conversations should go to the fast model, once TypeSafe has a key too. */
export function routingChosen(models: ClientModels | undefined): boolean {
  return (
    models !== undefined &&
    (models.fast !== undefined || models.router !== undefined) &&
    models.router?.sampleRate !== 0
  );
}

/** The provider's models saved in the config, as the picker shows them. */
export function configuredModels(providers: AiProvidersSettings, provider: string): AiModel[] {
  return (providers[provider]?.models ?? []).map((model) => ({
    model: `${provider}/${model.id}`,
    name: model.name ?? model.id,
    contextWindow: model.contextWindow ?? null,
    maxOutput: model.maxOutput ?? null,
    images: model.images ?? null,
    reasoning: model.reasoning ?? null,
    price: model.price,
    known: true,
    entered: true,
  }));
}
