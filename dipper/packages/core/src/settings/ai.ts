// Changes `models` and `ai_providers` in dipper.config.yaml: which model has each role, and where a
// provider's requests go (concept/models-and-usage.md#providers-and-keys). A key goes with the
// address it was entered for, so a change of address deletes it in the same step.
import { isMap, isSeq, type Document } from "yaml";
import { editClientConfig, type Around } from "../client-config/edit.ts";
import { removeIn } from "../repo/yaml-edit.ts";
import type { Context } from "../command.ts";
import { readClientConfig } from "../client-config/file.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { checkBaseUrl } from "../ai/base-url.ts";
import { pricedByDipper } from "../ai/ai-catalog.ts";
import {
  checkReturn,
  forgetHeldOnHost,
  holdOnLeaving,
  needsOwnKey,
  onHostKey,
  withoutSaved,
} from "../ai/host-key.ts";
import { PUBLIC_ONLY } from "../ai/network.ts";
import { aiPreset, customProviderId, RESERVED_PROVIDERS, type AiPreset } from "../ai-presets.ts";
import { resolveProvider } from "../ai/providers.ts";
import type { AiModelDetails, AiModelsInput, AiProviderInput, AiRole } from "../ai/schemas.ts";
import {
  isReady,
  keyStatusOf,
  modelIdOf,
  providerIdOf,
  roleModels,
  rolesOf,
  type AiConfig,
} from "../ai/settings.ts";
import { DEFAULT_FAST_MODEL, DEFAULT_PRIMARY_MODEL, routingChosen } from "../ai/settings-file.ts";
import { WRITTEN_OUT } from "../repo/yaml-print.ts";

function refuse(message: string): never {
  throw new CommandError("invalid_input", message);
}

/** The name as it is kept, on one line. */
function cleanName(name: string | undefined): string | undefined {
  return name?.replace(/\s+/gu, " ").trim();
}

export function unknownProvider(id: string): CommandError {
  return new CommandError(
    "not_found",
    `There is no AI provider ${id}. ai.settings.get lists them.`,
  );
}

/** Sets the value at the path, or removes it when there is none, leaving no empty entry behind. */
function setOrRemove(doc: Document, path: readonly string[], value: unknown): void {
  if (value === undefined) {
    removeIn(doc, path, 0);
  } else {
    doc.setIn(path, value);
  }
}

/** A provider as the edit leaves it. */
interface Saved {
  readonly name: string;
  readonly address: string;
  readonly keyless: boolean;
}

/** Gives a provider Dipper comes with another address, or its own back. */
function movePreset(
  doc: Document,
  preset: AiPreset,
  { name, api, keyless, baseUrl }: AiProviderInput,
  addressOf: (typed: string) => string,
): Saved {
  if (name !== undefined || api !== undefined || keyless !== undefined) {
    refuse(`Dipper comes with ${preset.name}, so only its address can change.`);
  }
  const address = baseUrl === null ? preset.baseUrl : addressOf(baseUrl);
  setOrRemove(
    doc,
    ["ai_providers", preset.id, "base_url"],
    address === preset.baseUrl ? undefined : address,
  );
  return { name: preset.name, address, keyless: false };
}

/** The input, with what the file already says of the provider for each field it leaves out. */
function withSaved({ aiProviders }: AiConfig, id: string, input: AiProviderInput): AiProviderInput {
  const { name, api, keyless } = aiProviders[id] ?? {};
  return {
    ...(name === undefined ? {} : { name }),
    ...(api === undefined ? {} : { api }),
    ...(keyless === undefined ? {} : { keyless }),
    ...input,
  };
}

/** Adds a provider of the workspace's own, or changes one. */
function writeCustom(
  doc: Document,
  id: string,
  { name: typed, api, baseUrl, keyless = false }: AiProviderInput,
  addressOf: (typed: string) => string,
): Saved {
  const name = cleanName(typed) ?? id;
  if (name === "") {
    refuse("Give the provider a name.");
  }
  if (api === undefined) {
    refuse(
      "Say which request format it takes in api: openai-completions, openai-responses, or anthropic-messages.",
    );
  }
  if (baseUrl === null) {
    refuse("Give the provider's address. Only one Dipper comes with has an address of its own.");
  }
  const address = addressOf(baseUrl);
  const entry = { name, api, base_url: address, keyless: keyless ? true : undefined };
  for (const [key, value] of Object.entries(entry)) {
    setOrRemove(doc, ["ai_providers", id, key], value);
  }
  return { name, address, keyless };
}

/** The provider the input is about: the one it names, or a new one with an ID from its name. */
function idFor({ aiProviders }: AiConfig, { id, name }: AiProviderInput): string {
  if (id !== undefined) {
    return id;
  }
  const clean = cleanName(name) ?? "";
  return clean === ""
    ? refuse("Give the provider a name.")
    : customProviderId(clean, Object.keys(aiProviders));
}

/** Whether the provider's saved key is no longer for where its requests go. */
function losesKey(before: AiConfig, id: string, after: Saved): boolean {
  const provider = resolveProvider(before.aiProviders, id);
  return provider === undefined || after.keyless || provider.baseUrl !== after.address;
}

/** Saves the provider, and deletes its key when that was entered for another address. */
export async function saveProvider(context: Context, input: AiProviderInput): Promise<void> {
  const addressOf = (typed: string) => checkBaseUrl(typed, context.aiNetwork ?? PUBLIC_ONLY);
  await editClientConfig(
    context,
    (doc, config) => {
      const id = idFor(config, input);
      const preset = aiPreset(id);
      if (preset === undefined && RESERVED_PROVIDERS.has(id)) {
        refuse(`${id} is the name of another provider. Choose a different one.`);
      }
      const saved =
        preset === undefined
          ? writeCustom(doc, id, withSaved(config, id, input), addressOf)
          : movePreset(doc, preset, input, addressOf);
      return {
        message: `Change AI provider ${saved.name}`,
        result: losesKey(config, id, saved) ? id : undefined,
      };
    },
    {
      check: async (after, before, gone) => {
        const { aiKeys } = context;
        const left = aiKeys && gone !== undefined ? withoutSaved(aiKeys, gone) : aiKeys;
        await checkReturn(context, before, { config: after, aiKeys: left });
      },
      afterWrite: async (gone) => {
        if (gone !== undefined) {
          await context.aiKeys?.remove(gone);
        }
        await forgetHeldOnHost(context, await readClientConfig(context.repoDir));
      },
    },
  );
}

/** What a person calls each role. */
export const ROLE_WORDS: Readonly<Record<AiRole, string>> = {
  primary: "regular",
  fast: "fast",
  fallback: "backup",
};

/** Why a provider stays while the role's model is its own. */
function inUse(role: AiRole, provider: string): string {
  const word = ROLE_WORDS[role];
  return role === "fallback"
    ? `The backup model is one of ${provider}'s. Change models.fallback with settings.set first.`
    : `The ${word} model is one of ${provider}'s. Choose another ${word} model first.`;
}

/** Forgets a provider an admin added, with its models and its key. */
export async function removeProvider(context: Context, id: string): Promise<void> {
  await editClientConfig(
    context,
    (doc, config) => {
      const preset = aiPreset(id);
      if (preset !== undefined) {
        refuse(
          `Dipper comes with ${preset.name}, so it can't be removed. Remove its key or change its address instead.`,
        );
      }
      const provider = resolveProvider(config.aiProviders, id);
      if (provider === undefined) {
        throw unknownProvider(id);
      }
      const [role] = rolesOf(config, id);
      if (role !== undefined) {
        throw new CommandError("conflict", inUse(role, provider.name));
      }
      removeIn(doc, ["ai_providers", id], 0);
      return { message: `Remove AI provider ${provider.name}`, result: undefined };
    },
    { afterWrite: async () => context.aiKeys?.remove(id) },
  );
}

type Choice = NonNullable<AiModelsInput["regular"]>;

/** Refuses a model whose provider couldn't answer. */
async function checkProviderReady(
  context: Context,
  { aiProviders }: AiConfig,
  model: string,
): Promise<void> {
  const id = providerIdOf(model);
  const provider = resolveProvider(aiProviders, id);
  if (provider === undefined) {
    refuse(`There is no AI provider ${id}. An admin adds it in Settings first.`);
  }
  const key = await keyStatusOf(context, id, provider.baseUrl);
  if (!isReady({ keyless: provider.keyless, key })) {
    const what = key.source === "unreadable" ? "Enter its key again" : "Add its key";
    throw new CommandError("conflict", `${provider.name} has no key to use. ${what} first.`);
  }
}

/** A model as `ai_providers.<id>.models` keeps it. */
function modelEntry(model: string, details: AiModelDetails) {
  const { name, contextWindow, maxOutput, images, reasoning, price } = details;
  const { input, output, cacheRead, cacheWrite } = price;
  const entry = {
    id: modelIdOf(model),
    name,
    context_window: contextWindow,
    max_output: maxOutput,
    images,
    reasoning,
    price: withoutUnset({ input, output, cache_read: cacheRead, cache_write: cacheWrite }),
  };
  return withoutUnset(entry);
}

const withoutUnset = (fields: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** Saves what the admin said of a model, over what the file has of it. */
function writeModel(doc: Document, model: string, details: AiModelDetails): void {
  const path = ["ai_providers", providerIdOf(model), "models"];
  const entry = doc.createNode(modelEntry(model, details), { ...WRITTEN_OUT, flow: true });
  const models = doc.getIn(path);
  if (!isSeq(models)) {
    doc.setIn(path, doc.createNode([]));
    doc.addIn(path, entry);
    return;
  }
  const at = models.items.findIndex((each) => isMap(each) && each.get("id") === entry.get("id"));
  if (at === -1) {
    models.add(entry);
  } else {
    models.set(at, entry);
  }
}

/** Keeps what the admin said of a model Dipper's own catalog doesn't know, and needs it said. */
function keepDetails(
  doc: Document,
  context: Context,
  config: AiConfig,
  { model, details }: Choice,
): void {
  // Dipper's own price counts, so what anyone types of a model it knows would change nothing.
  if (context.aiCatalog?.find(model) !== undefined) {
    return;
  }
  const provider = providerIdOf(model);
  const saved = (config.aiProviders[provider]?.models ?? []).some(
    ({ id }) => id === modelIdOf(model),
  );
  if (context.aiCatalog === undefined && aiPreset(provider) !== undefined && !saved) {
    throw needsWebServer(
      context,
      "Looking up an AI model",
      "This web server knows no AI models, so give the price in details of a provider of your own.",
    );
  }
  if (details !== undefined) {
    writeModel(doc, model, details);
  } else if (!saved) {
    refuse(
      `Dipper doesn't know what ${model} costs. Give its price per million tokens in details, so limits count it.`,
    );
  }
}

/** Gives a role its model, or Dipper's default back for null. */
async function chooseModel(
  doc: Document,
  context: Context,
  config: AiConfig,
  { key, now, byDefault, choice }: RoleChange,
): Promise<void> {
  if (choice === undefined) {
    return;
  }
  const model = choice?.model ?? byDefault;
  // The model a role already has may stay, even one only the server's settings reach.
  if (model !== now) {
    await checkProviderReady(context, config, model);
  }
  if (choice !== null && (model !== now || choice.details !== undefined)) {
    keepDetails(doc, context, config, choice);
    await checkPriced(context, config, model);
  }
  // `models` with nothing in it still says that chat is on, with Dipper's default.
  if (choice === null && config.models !== undefined) {
    removeIn(doc, ["models", key]);
  } else {
    doc.setIn(["models", key], model);
  }
}

/** Refuses a model on the host's key whose price Dipper would have to take from an admin. */
async function checkPriced(context: Context, config: AiConfig, model: string): Promise<void> {
  if (
    !pricedByDipper(context.aiCatalog, model) &&
    (await onHostKey(context, config.aiProviders, model))
  ) {
    throw new CommandError("conflict", needsOwnKey(model));
  }
}

interface RoleChange {
  readonly key: "primary" | "fast";
  /** The model the role has, undefined until chat is set up. */
  readonly now: string | undefined;
  readonly byDefault: string;
  readonly choice: Choice | null | undefined;
}

/** Whether the document has routing turned on. */
function routingIn(doc: Document): boolean {
  const rate = doc.getIn(["models", "router", "sample_rate"]);
  return (
    doc.hasIn(["models"]) &&
    routingChosen({
      primary: DEFAULT_PRIMARY_MODEL,
      ...(doc.hasIn(["models", "fast"]) ? { fast: DEFAULT_FAST_MODEL } : {}),
      ...(doc.hasIn(["models", "router"])
        ? { router: typeof rate === "number" ? { sampleRate: rate } : {} }
        : {}),
    })
  );
}

function setThinking(doc: Document, key: string, level: AiModelsInput["thinking"]): void {
  if (level === null) {
    removeIn(doc, ["models", key]);
  } else if (level !== undefined) {
    doc.setIn(["models", key], level);
  }
}

/** What every change of `models` checks and keeps, so the limit on the host's key still holds. */
export const aroundModels = (context: Context): Around<unknown> => ({
  check: async (after, before) => {
    await checkReturn(context, before, { config: after, aiKeys: context.aiKeys });
    await holdOnLeaving(context, before, after);
  },
  afterWrite: async () => forgetHeldOnHost(context, await readClientConfig(context.repoDir)),
});

/** Refuses a backup model that couldn't answer, or whose cost Dipper couldn't count. */
export async function checkBackup(
  context: Context,
  doc: Document,
  config: AiConfig,
  model: string,
): Promise<void> {
  await checkProviderReady(context, config, model);
  keepDetails(doc, context, config, { model });
  await checkPriced(context, config, model);
}

/** Turns chat on or off. On is what the file means by saying nothing. */
function switchChat(doc: Document, enabled: boolean | undefined): void {
  if (enabled === true) {
    removeIn(doc, ["models", "enabled"]);
  } else if (enabled === false) {
    doc.setIn(["models", "enabled"], false);
  }
}

/** The commit's line, which says so when chat was turned on or off and nothing else changed. */
function changeOf({ enabled, ...others }: AiModelsInput): string {
  return enabled === undefined || Object.keys(others).length > 0
    ? "Change AI models"
    : `Turn AI chat ${enabled ? "on" : "off"}`;
}

/** Refuses to change anything of a chat nobody chose a regular model for, but to choose one. */
function checkSetUp(
  { models }: AiConfig,
  { regular, enabled }: AiModelsInput,
  pinnedModel: string | undefined,
): void {
  if (models !== undefined || regular !== undefined) {
    return;
  }
  if (enabled !== false) {
    throw new CommandError("conflict", "Choose the regular model first, which turns chat on.");
  }
  throw new CommandError(
    "conflict",
    pinnedModel === undefined
      ? "Chat isn't set up, so there is nothing to turn off."
      : `Chat runs on ${pinnedModel}, which the server was started with, and nobody chose a regular model yet. Choose one first, then turn chat off.`,
  );
}

/** Saves the choices, committed as the person. A field left out stays as it is. */
export async function setModels(context: Context, input: AiModelsInput): Promise<void> {
  const edit = async (doc: Document, config: AiConfig) => {
    const { models } = config;
    checkSetUp(config, input, context.aiCatalog?.pinnedModel);
    const now = models === undefined ? undefined : roleModels(config);
    const wanted = input.routing ?? routingIn(doc);
    await chooseModel(doc, context, config, {
      key: "primary",
      now: now?.primary,
      byDefault: DEFAULT_PRIMARY_MODEL,
      choice: input.regular,
    });
    await chooseModel(doc, context, config, {
      key: "fast",
      now: now?.fast,
      byDefault: DEFAULT_FAST_MODEL,
      choice: input.fast,
    });
    setThinking(doc, "thinking", input.thinking);
    setThinking(doc, "fast_thinking", input.fastThinking);
    // A fast model alone turns routing on, so choosing or dropping one says so when it mustn't.
    if (routingIn(doc) !== wanted) {
      doc.setIn(["models", "router", "sample_rate"], wanted ? 1 : 0);
    }
    switchChat(doc, input.enabled);
    return { message: changeOf(input), result: undefined };
  };
  await editClientConfig(context, edit, aroundModels(context));
}
