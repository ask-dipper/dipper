// The workspace's AI as an admin sees it: which model has each role, each provider with where its
// key comes from, and whether chat can answer (concept/models-and-usage.md#providers-and-keys).
// Commands read the config again here rather than from the context, so a change shows at once.
import { pricedByDipper } from "./ai-catalog.ts";
import type { Context } from "../command.ts";
import { DEFAULT_THINKING_LEVEL } from "./thinking.ts";
import { signedIn } from "../surface.ts";
import { RESERVED_PROVIDERS, TYPESAFE } from "../ai-presets.ts";
import { resolveProviders, type ResolvedProvider } from "./providers.ts";
import {
  TYPESAFE_ORIGIN,
  type AiChosenModel,
  type AiKeyStatus,
  type AiModel,
  type AiProvider,
  type AiRole,
  type AiSettings,
} from "./schemas.ts";
import {
  chatOffReason,
  configuredModels,
  DEFAULT_FAST_MODEL,
  DEFAULT_PRIMARY_MODEL,
  routingChosen,
  type AiProvidersSettings,
  type ClientModels,
} from "./settings-file.ts";

/** The parts of the client's config that are about AI. */
export interface AiConfig {
  /** The in-app agent's AI models. Unset, the host names one. */
  readonly models: ClientModels | undefined;
  /** The AI providers admins added or gave another address, by ID. */
  readonly aiProviders: AiProvidersSettings;
}

/** The provider half of provider/model. */
export const providerIdOf = (model: string): string => model.slice(0, model.indexOf("/"));

/** The provider's own name for the model, which may hold more slashes. */
export const modelIdOf = (model: string): string => model.slice(model.indexOf("/") + 1);

/** The model each role has now, Dipper's default where nobody chose one. */
export function roleModels({ models }: Pick<AiConfig, "models">): Readonly<
  Partial<Record<AiRole, string>>
> & {
  readonly primary: string;
  readonly fast: string;
} {
  return {
    primary: models?.primary ?? DEFAULT_PRIMARY_MODEL,
    fast: models?.fast ?? DEFAULT_FAST_MODEL,
    ...(models?.fallback === undefined ? {} : { fallback: models.fallback }),
  };
}

/** The roles whose model is the provider's. */
export function rolesOf(config: AiConfig, provider: string): AiRole[] {
  const { primary, fast, fallback } = roleModels(config);
  const roles: readonly [AiRole, string | undefined][] = [
    ["primary", primary],
    ["fast", fast],
    ["fallback", fallback],
  ];
  return roles.flatMap(([role, model]) =>
    model !== undefined && providerIdOf(model) === provider ? [role] : [],
  );
}

/**
 * What Dipper knows of the provider's models: its catalog's, then the ones saved in the config that
 * the catalog doesn't have.
 */
export function knownModels(
  { aiCatalog }: Pick<Context, "aiCatalog">,
  { aiProviders }: Pick<AiConfig, "aiProviders">,
  provider: string,
): AiModel[] {
  const known = aiCatalog?.known(provider) ?? [];
  const names = new Set(known.map(({ model }) => model));
  const saved = configuredModels(aiProviders, provider).filter(({ model }) => !names.has(model));
  return [...known, ...saved.map((each) => aiCatalog?.find(each.model) ?? each)];
}

/**
 * What Dipper knows of a model. Its catalog counts before what an admin saved, as it does for what
 * a model costs, so a model saved before the catalog had it goes by the catalog.
 */
export function findModel(
  { aiCatalog }: Pick<Context, "aiCatalog">,
  { aiProviders }: Pick<AiConfig, "aiProviders">,
  model: string,
): AiModel | undefined {
  return (
    aiCatalog?.find(model) ??
    configuredModels(aiProviders, providerIdOf(model)).find((each) => each.model === model)
  );
}

/** Where the key for the address comes from. None where this Dipper holds no keys at all. */
export async function keyStatusOf(
  { aiKeys }: Pick<Context, "aiKeys">,
  provider: string,
  address: string,
): Promise<AiKeyStatus> {
  return aiKeys === undefined ? { source: "none" } : aiKeys.status(provider, address);
}

const HAS_KEY: ReadonlySet<AiKeyStatus["source"]> = new Set(["saved", "server"]);

/** Whether a provider can be asked: it has a key that still opens, or takes none. */
export const isReady = ({ keyless, key }: Pick<AiProvider, "keyless" | "key">): boolean =>
  keyless || HAS_KEY.has(key.source);

async function shown(
  context: Context,
  config: AiConfig,
  { id, name, custom, api, baseUrl, defaultBaseUrl, keyless, keysUrl }: ResolvedProvider,
): Promise<AiProvider> {
  return {
    id,
    name,
    custom,
    api,
    baseUrl,
    ...(defaultBaseUrl === undefined ? {} : { defaultBaseUrl }),
    keyless,
    key: keyless ? { source: "none" } : await keyStatusOf(context, id, baseUrl),
    ...(keysUrl === undefined ? {} : { keysUrl }),
    uses: rolesOf(config, id),
  };
}

/**
 * A provider Dipper has no settings for, which dipper.config.yaml names by hand in a model, such
 * as google. Only the server can hold its key.
 */
function namedByHand(config: AiConfig, id: string): AiProvider {
  return {
    id,
    name: id,
    custom: false,
    api: null,
    baseUrl: "",
    keyless: false,
    key: { source: "server" },
    uses: rolesOf(config, id),
  };
}

async function providersOf(context: Context, config: AiConfig): Promise<AiProvider[]> {
  const providers = await Promise.all(
    resolveProviders(config.aiProviders).map(async (each) => shown(context, config, each)),
  );
  const named = new Set(Object.values(roleModels(config)).map(providerIdOf));
  // Any other name is a provider whose entry someone took out by hand, and nothing answers for it.
  const others = [...named].filter(
    (id) => RESERVED_PROVIDERS.has(id) && !providers.some((each) => each.id === id),
  );
  return [...providers, ...others.map((id) => namedByHand(config, id))];
}

/** Whether the model may run on the key its provider has: on the host's, only at Dipper's price. */
const hostAllows = (
  { aiCatalog, aiHost }: Context,
  { key }: Pick<AiProvider, "key">,
  model: string,
): boolean => key.source !== "server" || aiHost?.login === true || pricedByDipper(aiCatalog, model);

/** Whether the provider can answer for the model with the key it has. */
function modelReady(
  context: Context,
  provider: AiProvider,
  known: AiModel | undefined,
  model: string,
): boolean {
  // Without a catalog, as in the CLI, Dipper can't tell a model that is gone from any other.
  return (
    isReady(provider) &&
    (context.aiCatalog === undefined ||
      (known !== undefined && hostAllows(context, provider, model)))
  );
}

function chosenModel(
  context: Context,
  config: AiConfig,
  providers: readonly AiProvider[],
  { model, isDefault }: Pick<AiChosenModel, "model" | "isDefault">,
): AiChosenModel {
  const known = findModel(context, config, model);
  const provider = providers.find(({ id }) => id === providerIdOf(model));
  return {
    model,
    name: known?.name ?? modelIdOf(model),
    isDefault,
    price: known?.price ?? null,
    reasoning: known?.reasoning ?? null,
    ready: provider !== undefined && modelReady(context, provider, known, model),
  };
}

function chatState(
  context: Context,
  { models }: AiConfig,
  regular: AiChosenModel,
): AiSettings["chat"] {
  const { pinnedModel } = context.aiCatalog ?? {};
  const answers = pinnedModel !== undefined || regular.ready;
  return chatOffReason(models, pinnedModel) ?? (answers ? "on" : "needs_key");
}

function routingOf(
  { models }: AiConfig,
  pinnedModel: string | undefined,
  { fast, typesafe }: Pick<AiSettings, "fast" | "typesafe">,
): AiSettings["routing"] {
  const chosen = routingChosen(models);
  // A model the server was started with answers everything.
  const works = pinnedModel === undefined && fast.ready && HAS_KEY.has(typesafe.source);
  return { on: chosen && works, chosen };
}

function thinkingOf({ models }: AiConfig): AiSettings["thinking"] {
  return {
    regular: models?.thinking ?? DEFAULT_THINKING_LEVEL,
    fast: models?.fastThinking ?? null,
  };
}

/** Everything the page shows, with no key in it. */
export async function aiSettings(context: Context, config: AiConfig): Promise<AiSettings> {
  const { models } = config;
  const [providers, typesafe] = await Promise.all([
    providersOf(context, config),
    keyStatusOf(context, TYPESAFE, TYPESAFE_ORIGIN),
  ]);
  const { primary, fast: fastModel } = roleModels(config);
  const choose = (model: string, isDefault: boolean) =>
    chosenModel(context, config, providers, { model, isDefault });
  const regular = choose(primary, primary === DEFAULT_PRIMARY_MODEL);
  const fast = choose(fastModel, models?.fast === undefined);
  const pinnedModel = context.aiCatalog?.pinnedModel;
  return {
    chat: chatState(context, config, regular),
    enabled: models?.enabled !== false,
    ...(pinnedModel === undefined ? {} : { pinnedModel }),
    regular,
    fast,
    routing: routingOf(config, pinnedModel, { fast, typesafe }),
    thinking: thinkingOf(config),
    providers,
    typesafe,
    canSaveKeys: context.aiKeys?.canSave === true && signedIn(context.surface),
  };
}
