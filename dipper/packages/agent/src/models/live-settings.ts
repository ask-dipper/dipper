// The agent's AI settings as they are now (concept/models-and-usage.md#providers-and-keys): which
// models it runs on, and which providers have what they need. Admins change them while Dipper runs,
// so each message, routine and summary reads them again. Unchanged settings rebuild nothing.
import {
  AI_PRESETS,
  chatOffReason,
  DEFAULT_FAST_MODEL,
  DEFAULT_PRIMARY_MODEL,
  pricedByDipper,
  resolveProviders,
  routingChosen,
  TYPESAFE,
  TYPESAFE_ORIGIN,
  typesafeDecider,
  type AiCatalog,
  type AiKeys,
  type AiKeyStatus,
  type AiNetwork,
  type AiProvidersSettings,
  type ChatOffReason,
  type ClientModels,
  type Decider,
  type ResolvedProvider,
  type ThinkingLevel,
} from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import type { ModelRef } from "@earendil-works/pi-durable";
import { jevJudge, type Judge } from "../hooks/judge.ts";
import { hostUse, type HostUse } from "../usage/host-use.ts";
import { aiCatalog, findIn } from "./catalog.ts";
import { liveModels, type LiveModels } from "./live-models.ts";
import { modelRef } from "./model-ref.ts";
import { providerFor } from "./providers.ts";

/** Turn-1 routing between the fast model and the regular one, backed by TypeSafe's Jev. */
interface RouterSettings {
  readonly fast: string;
  readonly sampleRate?: number | undefined;
  readonly threshold?: number | undefined;
  readonly decide: Decider;
  readonly random?: (() => number) | undefined;
}

/** What an admin can change while the agent runs. */
export interface ModelSettings {
  /** The AI model new conversations run on, as provider/model. */
  readonly model: string;
  /** Why chat is off: nobody chose a model, or an admin turned it off. Left out, it is on. */
  readonly off?: ChatOffReason;
  /** The workspace's fast model for app summaries, independent of chat routing. */
  readonly summaryModel?: string;
  /** The default thinking level for new conversations, clamped to the model. Defaults to high. */
  readonly thinking?: ThinkingLevel;
  /** Fast chats inherit the primary level unless the workspace overrides it. */
  readonly fastThinking?: ThinkingLevel;
  /**
   * Says whether the person's own message asked for a write, so it runs without asking. Left out,
   * the agent asks before every write.
   */
  readonly judge?: Judge | undefined;
  /** Optional Turn-1 binary model router (fast vs. primary). */
  readonly router?: RouterSettings | undefined;
}

/** The host's AI keys, the ones set on the server. */
export interface HostKeys {
  /** Whether the model's next request would go out on one, by the settings last read. */
  readonly on: (model: ModelRef) => boolean;
  /** Whether the server has one for the provider, whatever key is saved over it. */
  readonly held: (provider: string) => boolean;
  /** The use that ran on one. */
  readonly use: HostUse;
}

export interface LiveSettings {
  /** The settings as last read. The same object until something changes. */
  readonly now: () => ModelSettings;
  /** Reads the settings and which keys there are again. */
  readonly refresh: () => Promise<void>;
  /** Whether the model exists and its provider has what it needs to answer. */
  readonly ready: (model: ModelRef) => Promise<boolean>;
  readonly catalog?: AiCatalog;
  /** Left out, nothing says whose key a request uses, so all of it counts as the host's. */
  readonly hostKeys?: HostKeys;
}

/** Settings that never change, as in tests and a developer's own window. */
export function fixedSettings(settings: ModelSettings): LiveSettings {
  return {
    now: () => settings,
    refresh: async () => Promise.resolve(),
    ready: async () => Promise.resolve(true),
  };
}

interface LiveOptions {
  /** Reads dipper.config.yaml. */
  readonly read: () => Promise<{
    readonly models: ClientModels | undefined;
    readonly aiProviders: AiProvidersSettings;
  }>;
  readonly keys: AiKeys;
  readonly network: AiNetwork;
  /** pi-ai's own models, reached with the server's keys or a developer's Pi login. */
  readonly base: Models;
  /** pi-ai's own providers, which the workspace's keys and addresses are put on. */
  readonly builtin: Pick<Models, "getProvider" | "getModels">;
  /** Whether `base` is a developer's Pi login, which stands in for a key nobody entered. */
  readonly localCodex: boolean;
  /** The Jev release to ask. */
  readonly jev: string;
  /** The model the server was started with, which overrides the chosen ones. */
  readonly pinnedModel?: string | undefined;
  readonly thinking?: ThinkingLevel | undefined;
  /** Told of settings that couldn't be read again, or no decision. The last settings stay. */
  readonly onError: (error: unknown) => void;
  /** Hears when trying a model crosses a spending limit. */
  readonly onAlert?: AiCatalog["alert"] | undefined;
}

export interface OpenSettings extends LiveSettings {
  readonly models: Models;
  readonly catalog: AiCatalog;
  readonly hostKeys: HostKeys;
}

/** Where a provider's key comes from, or that it needs none. */
type Held = AiKeyStatus["source"] | "keyless";

interface Found {
  readonly models: ClientModels | undefined;
  readonly aiProviders: AiProvidersSettings;
  readonly held: ReadonlyMap<string, Held>;
  readonly jev: Held;
}

const usable = (held: Held | undefined): boolean =>
  held === "saved" || held === "server" || held === "keyless";

/** Jev with TypeSafe's key as it is at each question. */
function liveDecider(keys: AiKeys, model: string): Decider {
  return async (asked, signal) => {
    const key = await keys.open(TYPESAFE, TYPESAFE_ORIGIN);
    return key === undefined
      ? { ok: false, reason: "http" }
      : typesafeDecider({ key, model })(asked, signal);
  };
}

/** The fast model's name without the provider, as Pi's local ChatGPT login has it. */
const FAST_MODEL_ID = DEFAULT_FAST_MODEL.replace(/^[^/]+\//u, "");

function summaryModel(
  models: Models,
  configured: ClientModels | undefined,
  primary: string,
  localCodex: boolean,
): string {
  if (configured?.fast !== undefined) {
    return configured.fast;
  }
  if (!localCodex || !primary.startsWith("openai-codex/")) {
    return DEFAULT_FAST_MODEL;
  }
  // Pi's local login doesn't supply an OpenAI API key. Its offline catalog can lag web:chat.
  const fast = [FAST_MODEL_ID, "gpt-6.2-sol", "gpt-6.1-sol"].find(
    (id) => models.getModel("openai-codex", id)?.input.includes("text") === true,
  );
  return fast === undefined ? primary : `openai-codex/${fast}`;
}

function thinkingDefaults(models: ClientModels | undefined, override: ThinkingLevel | undefined) {
  const thinking = override ?? models?.thinking;
  const fastThinking = override ?? models?.fastThinking;
  return {
    ...(thinking === undefined ? {} : { thinking }),
    ...(fastThinking === undefined ? {} : { fastThinking }),
  };
}

/**
 * Reads one after another, and once more for whoever asks while a read is under way: that one may
 * have started before the change they are asking about.
 */
function oneAtATime(read: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> = Promise.resolve();
  let waiting: Promise<void> | undefined;
  return async () => {
    waiting ??= running.then(async () => {
      waiting = undefined;
      running = read();
      await running;
    });
    return waiting;
  };
}

async function find({ read, keys }: LiveOptions): Promise<Found> {
  const { models, aiProviders } = await read();
  const heldFor = async ({ id, baseUrl, keyless }: ResolvedProvider): Promise<[string, Held]> => [
    id,
    keyless ? "keyless" : (await keys.status(id, baseUrl)).source,
  ];
  const [jev, ...held] = await Promise.all([
    keys.status(TYPESAFE, TYPESAFE_ORIGIN),
    ...resolveProviders(aiProviders).map(heldFor),
  ]);
  return { models, aiProviders, held: new Map(held), jev: jev.source };
}

/** Puts the workspace's providers in place. */
function useProviders(
  live: LiveModels,
  { base, builtin, keys, network, localCodex, using }: LiveOptions & Pick<HostUse, "using">,
  { aiProviders, held }: Found,
): void {
  const alike = builtin.getModels();
  const own = resolveProviders(aiProviders).filter(
    ({ id, guarded }) =>
      // A developer's Pi login may reach the provider with no key in Dipper.
      !localCodex || guarded || !["none", "server"].includes(held.get(id) ?? "none"),
  );
  live.use(
    own.map((provider) =>
      providerFor(provider, aiProviders, {
        keys,
        using,
        network,
        builtin: provider.custom ? undefined : builtin.getProvider(provider.id),
        known: provider.custom ? [] : base.getModels(provider.id),
        alike,
      }),
    ),
  );
}

/** Routing needs both models and Jev's key, and gives way to a model named at the start. */
function routerSettings(
  chosen: ClientModels | undefined,
  decide: Decider,
): Pick<ModelSettings, "router"> {
  return routingChosen(chosen)
    ? { router: { fast: chosen?.fast ?? DEFAULT_FAST_MODEL, ...chosen?.router, decide } }
    : {};
}

/** The settings the workspace's choices come to. */
function settingsOf(
  { pinnedModel, thinking }: LiveOptions,
  { models: chosen, jev }: Found,
  { fast, judge, decide }: Deciding,
): ModelSettings {
  const off = chatOffReason(chosen, pinnedModel);
  const decides = usable(jev);
  const routes = decides && fast !== undefined && pinnedModel === undefined;
  return {
    ...(off === undefined ? {} : { off }),
    model: regularModel(pinnedModel, chosen),
    ...(off === undefined && fast !== undefined ? { summaryModel: fast } : {}),
    ...thinkingDefaults(chosen, thinking),
    ...(decides ? { judge } : {}),
    ...(routes ? routerSettings(chosen, decide) : {}),
  };
}

interface Deciding {
  /** The model summaries run on, when it can answer. */
  readonly fast: string | undefined;
  readonly judge: Judge;
  readonly decide: Decider;
}

function regularModel(pinned: string | undefined, chosen: ClientModels | undefined): string {
  return pinned ?? chosen?.primary ?? DEFAULT_PRIMARY_MODEL;
}

/** Whether the server has a key for the provider at its own address, whatever is saved over it. */
function serverHolds({ keys, localCodex }: LiveOptions, id: string, own: boolean): boolean {
  if (localCodex) {
    return false;
  }
  const preset = AI_PRESETS.find((each) => each.id === id);
  return preset === undefined ? !own : keys.hasServerKey(id, preset.baseUrl);
}

/** Opens the settings, and reads them once: a file Dipper can't read stops it here. */
export async function openSettings(options: LiveOptions): Promise<OpenSettings> {
  const { base, keys, localCodex, pinnedModel, onError } = options;
  const priced = (model: string): boolean => pricedByDipper({ find: findIn(base) }, model);
  const use = hostUse(priced);
  const live = liveModels(base, { use, onServer: !localCodex });
  const { models } = live;
  const decide = liveDecider(keys, options.jev);
  const judge = jevJudge(decide, onError);

  /** pi-ai's own providers have only the server's keys, except on a developer's own login. */
  const onHostKey = ({ held }: Found, { provider }: ModelRef): boolean =>
    live.has(provider) ? held.get(provider) === "server" : !localCodex;

  const readyIn = async (found: Found, model: ModelRef): Promise<boolean> => {
    const { held } = found;
    if (
      models.getModel(model.provider, model.modelId) === undefined ||
      (onHostKey(found, model) && !priced(`${model.provider}/${model.modelId}`))
    ) {
      return false;
    }
    return live.has(model.provider)
      ? usable(held.get(model.provider))
      : (await models.checkAuth(model.provider)) !== undefined;
  };

  /** Reads everything, and keeps what it came to last time when that is the same. */
  const read = async (last?: Read): Promise<Read> => {
    const found = await find(options);
    const said = JSON.stringify({ ...found, held: [...found.held] });
    if (said !== last?.said) {
      useProviders(live, { ...options, using: use.using }, found);
    }
    const regular = regularModel(pinnedModel, found.models);
    const named = summaryModel(models, found.models, regular, localCodex);
    const fast = (await readyIn(found, modelRef(named))) ? named : undefined;
    return last !== undefined && said === last.said && fast === last.fast
      ? last
      : { found, said, fast, settings: settingsOf(options, found, { fast, judge, decide }) };
  };

  let last = await read();
  const refresh = oneAtATime(async () => {
    try {
      last = await read(last);
    } catch (error) {
      onError(error);
    }
  });
  const ready = async (model: ModelRef): Promise<boolean> => readyIn(last.found, model);
  return {
    models,
    now: () => last.settings,
    refresh,
    ready,
    catalog: aiCatalog({ ...options, models, refresh, ready, during: use.during }),
    hostKeys: {
      on: (model) => onHostKey(last.found, model),
      held: (provider) => serverHolds(options, provider, live.has(provider)),
      use,
    },
  };
}

interface Read {
  readonly found: Found;
  /** What was read, to tell whether anything changed. */
  readonly said: string;
  readonly fast: string | undefined;
  readonly settings: ModelSettings;
}
