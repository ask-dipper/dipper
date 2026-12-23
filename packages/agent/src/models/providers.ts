// Builds pi-ai's providers from what the workspace set (concept/models-and-usage.md#providers-and-keys):
// the ones Dipper comes with, at their own address or another, and the ones admins added. A key is
// read as each request starts, so a replaced one counts on the next, and only for the address the
// provider has.
import {
  guardedFetch,
  type AiApi,
  type AiKeys,
  type AiNetwork,
  type AiProvidersSettings,
  type ConfiguredModel,
  type ResolvedProvider,
} from "@dipper/core";
import {
  lazyStream,
  type Api,
  type AssistantMessageEvent,
  type Model,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { createProvider, type Provider } from "@earendil-works/pi-ai/models";

/** What reaches a provider at an address of the workspace's own. */
export interface Reach {
  readonly keys: AiKeys;
  readonly network: AiNetwork;
  /** pi-ai's own provider of this name, for one Dipper comes with. */
  readonly builtin: Provider | undefined;
  /** The models pi-ai knows of it. */
  readonly known: readonly Model<Api>[];
  /** Every model pi-ai knows, for how one an admin's server also offers wants to be asked. */
  readonly alike: readonly Model<Api>[];
}

/** pi-ai asks for some key even of a server that takes none. It never leaves Dipper. */
const NO_KEY = "none";

/**
 * The key for a request, read as it starts. pi-ai reads a key set on the server itself only while
 * the provider is on its own address and nobody saved another, since it would send it anywhere.
 */
function authOf(
  provider: ResolvedProvider,
  { keys, builtin }: Pick<Reach, "keys" | "builtin">,
): Provider["auth"] {
  const { id, baseUrl, guarded, keyless, name } = provider;
  return {
    apiKey: {
      name: `${name} API key`,
      resolve: async ({ ctx, signal }) => {
        if (keyless) {
          return { auth: { apiKey: NO_KEY } };
        }
        const apiKey = await keys.open(id, baseUrl);
        if (apiKey !== undefined) {
          return { auth: { apiKey } };
        }
        const { source } = await keys.status(id, baseUrl);
        return source === "server" && !guarded
          ? builtin?.auth.apiKey?.resolve({ ctx, signal })
          : undefined;
      },
    },
  };
}

/** Headers the request formats need. A header set on the server for its own provider isn't one. */
const SENT_HEADERS = new Set([
  "accept",
  "anthropic-beta",
  "anthropic-version",
  "content-type",
  "session_id",
  "user-agent",
  "x-client-request-id",
  "x-session-affinity",
  "x-session-id",
]);

/** The key's header, as the request format names it. */
function keyHeader(api: Api, key: string): [string, string] {
  return api === "anthropic-messages" && !key.includes("sk-ant-oat")
    ? ["x-api-key", key]
    : ["authorization", `Bearer ${key}`];
}

/**
 * The fetch for one request to an address of the workspace's own. The providers' libraries add
 * headers from the server's settings, such as OPENAI_ORG_ID, so only the ones named here go out,
 * with this provider's key.
 */
function fetchFor(
  model: Model<Api>,
  key: string | undefined,
  send: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return async (input, init) => {
    const headers = new Headers();
    for (const [name, value] of new Headers(init?.headers)) {
      if (SENT_HEADERS.has(name)) {
        headers.set(name, value);
      }
    }
    if (key !== undefined && key !== NO_KEY) {
      headers.set(...keyHeader(model.api, key));
    }
    return send(input, { ...init, headers });
  };
}

/** The stream, with the key taken out of an error, in case the server repeated it in its reply. */
async function* withoutKey(
  events: AsyncIterable<AssistantMessageEvent>,
  key: string | undefined,
): AsyncGenerator<AssistantMessageEvent> {
  for await (const event of events) {
    const said = event.type === "error" ? event.error.errorMessage : undefined;
    yield event.type === "error" && said !== undefined && key !== undefined && key !== NO_KEY
      ? { ...event, error: { ...event.error, errorMessage: said.replaceAll(key, "[key]") } }
      : event;
  }
}

type Streams = Pick<ProviderStreams, "stream" | "streamSimple">;

/** The streams, with no key in their errors, sent with `send` when there is one. */
function safeStreams(streams: Streams, send?: typeof globalThis.fetch): Streams {
  const sending = <T extends { readonly apiKey?: string } | undefined>(
    model: Model<Api>,
    options: T,
  ) =>
    send === undefined ? options : { ...options, fetch: fetchFor(model, options?.apiKey, send) };
  const safely = (
    model: Model<Api>,
    key: string | undefined,
    open: () => AsyncIterable<AssistantMessageEvent>,
  ) => lazyStream(model, async () => Promise.resolve(withoutKey(open(), key)));
  return {
    stream: (model, transcript, options) =>
      safely(model, options?.apiKey, () =>
        streams.stream(model, transcript, sending(model, options)),
      ),
    streamSimple: (model, transcript, options) =>
      safely(model, options?.apiKey, () =>
        streams.streamSimple(model, transcript, sending(model, options)),
      ),
  };
}

/** The base URL as pi-ai's libraries take it: Anthropic's adds the version itself. */
function requestBase(api: Api, baseUrl: string): string {
  return api === "anthropic-messages" ? baseUrl.replace(/\/v1$/u, "") : baseUrl;
}

/**
 * A known model at the provider's address. Some of a provider's models are a step above or below
 * its base URL, such as OpenRouter's in Anthropic's format, and stay there.
 */
function movedTo(baseUrl: string, from: string, model: Model<Api>): Model<Api> {
  const below = model.baseUrl.startsWith(from) ? model.baseUrl.slice(from.length) : "";
  const above = from.startsWith(model.baseUrl) ? from.slice(model.baseUrl.length) : "";
  const moved =
    above !== "" && baseUrl.endsWith(above) ? baseUrl.slice(0, -above.length) : baseUrl + below;
  return { ...model, baseUrl: requestBase(model.api, moved) };
}

const DEFAULT_CONTEXT = 128_000;
const DEFAULT_OUTPUT = 16_384;

/** OpenAI's own newer models refuse the older name of the output limit, which most servers take. */
const NEWER_OPENAI = /(?:^|\/)(?:o\d|gpt-[5-9])/u;

/** How to ask a model on a server that isn't its maker's: only what such servers all take. */
function plainRequests(api: AiApi, id: string): Pick<Model<Api>, "compat"> {
  switch (api) {
    case "openai-completions":
      return {
        compat: {
          supportsStore: false,
          supportsDeveloperRole: false,
          maxTokensField: NEWER_OPENAI.test(id) ? "max_completion_tokens" : "max_tokens",
        },
      };
    case "anthropic-messages":
      return { compat: { supportsEagerToolInputStreaming: false } };
    case "openai-responses":
      return {};
  }
}

/** pi-ai's facts about how to ask a model, when it knows one of this name and format. */
function askedAs(
  { api }: ResolvedProvider,
  id: string,
  alike: readonly Model<Api>[],
): Partial<Pick<Model<Api>, "compat" | "thinkingLevelMap">> {
  const name = id.slice(id.lastIndexOf("/") + 1);
  const same = alike.find((model) => model.api === api && model.id === name);
  return same === undefined
    ? plainRequests(api, id)
    : {
        ...(same.compat === undefined ? {} : { compat: same.compat }),
        ...(same.thinkingLevelMap === undefined ? {} : { thinkingLevelMap: same.thinkingLevelMap }),
      };
}

/** A model an admin described. A cache price left out counts as input, so a limit isn't passed. */
function describedModel(
  provider: ResolvedProvider,
  { id, name = id, contextWindow = DEFAULT_CONTEXT, maxOutput, price, ...rest }: ConfiguredModel,
  alike: readonly Model<Api>[],
): Model<Api> {
  const { api, baseUrl } = provider;
  return {
    id,
    name,
    api,
    provider: provider.id,
    baseUrl: requestBase(api, baseUrl),
    reasoning: rest.reasoning === true,
    input: rest.images === true ? ["text", "image"] : ["text"],
    contextWindow,
    maxTokens: maxOutput ?? Math.min(DEFAULT_OUTPUT, Math.floor(contextWindow / 4)),
    cost: {
      input: price.input,
      output: price.output,
      cacheRead: price.cacheRead ?? price.input,
      cacheWrite: price.cacheWrite ?? price.input,
    },
    ...askedAs(provider, id, alike),
  };
}

/** The provider's models: the ones pi-ai knows, then those admins described. */
function modelsOf(
  provider: ResolvedProvider,
  settings: AiProvidersSettings,
  { known, alike }: Reach,
): Model<Api>[] {
  const { id, baseUrl, defaultBaseUrl = baseUrl, guarded } = provider;
  const listed = guarded
    ? known.map((model) => movedTo(baseUrl, defaultBaseUrl, model))
    : [...known];
  const names = new Set(listed.map((model) => model.id));
  const described = (settings[id]?.models ?? []).filter((model) => !names.has(model.id));
  return [...listed, ...described.map((model) => describedModel(provider, model, alike))];
}

/** The provider as pi-ai runs it, with the workspace's address, models and key. */
export function providerFor(
  provider: ResolvedProvider,
  settings: AiProvidersSettings,
  reach: Reach,
): Provider {
  const { id, name, baseUrl, guarded } = provider;
  const { builtin, network } = reach;
  const auth = authOf(provider, reach);
  const models = modelsOf(provider, settings, reach);
  if (!guarded && builtin !== undefined) {
    return {
      ...builtin,
      ...safeStreams(builtin),
      auth,
      getModels: () => models,
      getAllModels: () => models,
    };
  }
  const send = guardedFetch(network);
  return createProvider({
    id,
    name,
    baseUrl,
    auth,
    models,
    api: {
      "openai-responses": safeStreams(openAIResponsesApi(), send),
      "openai-completions": safeStreams(openAICompletionsApi(), send),
      "anthropic-messages": safeStreams(anthropicMessagesApi(), send),
    },
  });
}
