// Made-up AI settings, limits, and connection keys for Acme, for the stories and tests of
// Settings' AI and API keys page and Usage. No key here is real, or whole.
import type {
  AiChosenModel,
  AiKeyStatus,
  AiModel,
  AiModelList,
  AiModelsInput,
  AiProvider,
  AiProviderInput,
  AiSettings,
  ConnectionList,
  KeyForm,
  KeyStatus,
  SourceKey,
  SourceKeyList,
  SourceList,
  UsageLimitsInput,
  UsageStatus,
} from "@dipper/core/browser";
import { ApiError, type Api } from "../src/client/api.ts";
import { CALENDAR } from "../test/client/fake-api.ts";

const NONE = { source: "none" } as const;
const SAVED = {
  source: "saved",
  setBy: "maya@acme.com",
  setAt: "2026-11-03T15:20:00.000Z",
  ending: "4f2a",
} as const;

type More = Partial<AiProvider>;

/** A provider Dipper comes with, on its own address and with no key, unless `more` says so. */
function provider(id: string, name: string, baseUrl: string, more: More = {}): AiProvider {
  return {
    id,
    name,
    custom: false,
    api: "openai-completions",
    baseUrl,
    defaultBaseUrl: baseUrl,
    keyless: false,
    key: NONE,
    keysUrl: `https://${id}.example.com/keys`,
    uses: [],
    ...more,
  };
}

export const ANTHROPIC = provider("anthropic", "Anthropic", "https://api.anthropic.com", {
  api: "anthropic-messages",
  key: { ...SAVED, hostKeyBehind: true },
  uses: ["primary"],
});
export const FIREWORKS = provider(
  "fireworks",
  "Fireworks",
  "https://api.fireworks.ai/inference/v1",
  { key: { source: "server" }, uses: ["fast"] },
);
const {
  defaultBaseUrl: _own,
  keysUrl: _keys,
  ...plain
} = provider("acme-gateway", "Acme gateway", "https://ai.acme.com/v1");
export const GATEWAY: AiProvider = {
  ...plain,
  custom: true,
  key: {
    source: "saved",
    setBy: "omar@acme.com",
    setAt: "2026-10-12T15:20:00.000Z",
    ending: "9c1e",
  },
};

const OTHERS: readonly AiProvider[] = [
  provider("openai", "OpenAI", "https://api.openai.com/v1", { api: "openai-responses" }),
  provider("openrouter", "OpenRouter", "https://openrouter.ai/api/v1"),
  provider("groq", "Groq", "https://api.groq.com/openai/v1"),
  provider("together", "Together", "https://api.together.ai/v1"),
  provider("deepseek", "DeepSeek", "https://api.deepseek.com"),
  provider("xai", "xAI", "https://api.x.ai/v1"),
];

/** Chat is on, with a model from each of two providers, and no key for Jev. */
export const AI_SETTINGS: AiSettings = {
  chat: "on",
  enabled: true,
  regular: {
    model: "anthropic/claude-large",
    name: "Claude Large",
    isDefault: false,
    price: { input: 5, output: 25 },
    reasoning: true,
    ready: true,
  },
  fast: {
    model: "fireworks/swift-small",
    name: "Swift Small",
    isDefault: true,
    price: { input: 0.15, output: 0.6 },
    reasoning: true,
    ready: true,
  },
  routing: { on: false, chosen: false },
  thinking: { regular: "high", fast: null },
  providers: [ANTHROPIC, FIREWORKS, GATEWAY, ...OTHERS],
  typesafe: NONE,
  canSaveKeys: true,
};

/** A new workspace: nobody chose a model, and no provider has a key. */
export const AI_NEW: AiSettings = {
  ...AI_SETTINGS,
  chat: "not_set_up",
  regular: { ...AI_SETTINGS.regular, isDefault: true, ready: false },
  fast: { ...AI_SETTINGS.fast, ready: false },
  providers: [{ ...ANTHROPIC, key: NONE }, { ...FIREWORKS, key: NONE }, ...OTHERS],
};

const model = (name: string, title: string, more: Partial<AiModel> = {}): AiModel => ({
  model: name,
  name: title,
  contextWindow: 200_000,
  maxOutput: 64_000,
  images: true,
  reasoning: true,
  price: { input: 3, output: 15 },
  known: true,
  ...more,
});

const LISTS: Readonly<Record<string, AiModelList>> = {
  anthropic: {
    provider: "anthropic",
    from: "provider",
    models: [
      model("anthropic/claude-large", "Claude Large", {
        contextWindow: 1_000_000,
        price: { input: 5, output: 25 },
      }),
      model("anthropic/claude-medium", "Claude Medium"),
      model("anthropic/claude-small", "Claude Small", { price: { input: 0.8, output: 4 } }),
    ],
  },
  fireworks: {
    provider: "fireworks",
    from: "provider",
    models: [
      model("fireworks/swift-small", "Swift Small", {
        images: false,
        contextWindow: 131_072,
        price: { input: 0.15, output: 0.6 },
      }),
      ...Array.from({ length: 14 }, (_, index) =>
        model(`fireworks/open-${String(index + 1)}`, `Open Model ${String(index + 1)}`, {
          images: index % 3 === 0,
          price: { input: 0.05 * (index + 1), output: 0.2 * (index + 1) },
        }),
      ),
    ],
  },
  "acme-gateway": {
    provider: "acme-gateway",
    from: "provider",
    models: [
      model("acme-gateway/acme-large", "acme-large", {
        contextWindow: null,
        maxOutput: null,
        images: null,
        reasoning: null,
        price: null,
        known: false,
      }),
      model("acme-gateway/acme-coder", "Acme Coder", {
        contextWindow: 128_000,
        maxOutput: 16_000,
        images: false,
        price: { input: 0.075, output: 0.3, cacheRead: 0.0075 },
        known: false,
      }),
      model("acme-gateway/acme-small", "Acme Small", {
        contextWindow: 64_000,
        maxOutput: null,
        images: null,
        reasoning: null,
        price: { input: 3000, output: 6000 },
        entered: true,
      }),
    ],
  },
};

/** Acme's month, past fair use, with one person at the limit and one with their own. */
export const USAGE: UsageStatus = {
  month: "2026-11",
  spentUsd: 62.5,
  fairUseUsd: 50,
  ceilingUsd: 150,
  percentOfCeiling: 41.7,
  overageUsd: 12.5,
  perPersonUsd: 20,
  yourLimitUsd: 20,
  host: { spentUsd: 12.4, limitUsd: 50, used: false },
  canRaiseWorkspace: true,
  people: [
    {
      person: "sam@acme.com",
      costUsd: 38.25,
      runs: 31,
      limitUsd: 40,
      ownLimit: true,
      listed: true,
    },
    {
      person: "maya@acme.com",
      costUsd: 20.05,
      runs: 12,
      limitUsd: 20,
      ownLimit: false,
      listed: true,
    },
    {
      person: "jo@acme.com",
      costUsd: 4.2,
      runs: 3,
      limitUsd: null,
      ownLimit: false,
      listed: false,
    },
    { person: "priya@acme.com", costUsd: 0, runs: 0, limitUsd: 20, ownLimit: false, listed: true },
  ],
};

const HOST_KEY = { source: "server" } as const;

/** Every model runs on the host's keys, and nobody at Acme has added one. */
export const AI_ON_HOST: AiSettings = {
  ...AI_SETTINGS,
  providers: [{ ...ANTHROPIC, key: HOST_KEY }, FIREWORKS, ...OTHERS],
  typesafe: HOST_KEY,
};

/** The host's limit is reached, so nothing answers on the host's keys. */
export const USAGE_HOST_USED: UsageStatus = {
  ...USAGE,
  host: { spentUsd: 50.18, limitUsd: 50, used: true },
};

/** The host set no limit on its keys, so only it can raise the workspace's. */
export const USAGE_LOCKED: UsageStatus = {
  ...USAGE,
  host: { spentUsd: 62.5, limitUsd: null, used: false },
  canRaiseWorkspace: false,
};

const SET = { set: true, setBy: "maya@acme.com", setAt: "2026-09-18T15:00:00.000Z" };

function connection(source: string, label: string, more: Partial<SourceKey> = {}): SourceKey {
  return {
    source,
    label,
    source_label: label,
    file: `${source}.json`,
    sources: [source],
    form: true,
    on: true,
    pipe: false,
    connector: source,
    key: SET,
    ...more,
  };
}

/** A few connections: one with no key yet, one an operator writes, one shared, and a pipe. */
export const SOURCE_KEYS: SourceKeyList = {
  set_up: true,
  connections: [
    connection("shopify", "Shopify"),
    connection("klaviyo", "Klaviyo", { on: false, key: { set: false } }),
    connection("google_ads", "Google", { sources: ["google_ads", "google_analytics"] }),
    connection("bigquery", "BigQuery Vendor", {
      connection: "vendor",
      source_label: "BigQuery",
      file: "bigquery_vendor.json",
      on: false,
      key: { ...SET, setBy: "omar@acme.com" },
    }),
    connection("quickbooks", "QuickBooks", { form: false, key: { set: true } }),
    connection("warehouse_counts", "Warehouse Counts", { pipe: true }),
  ],
  others: [
    { source: "stripe", label: "Stripe", connections: false },
    { source: "meta_ads", label: "Meta Ads", connections: false },
    { source: "google_sheets", label: "Google Sheets", connections: true },
  ],
};

/** No key yet, and every connector the library has to add one for. */
export const WHOLE_LIBRARY: SourceKeyList = {
  set_up: true,
  connections: [],
  others: [
    ["bigquery", "BigQuery"],
    ["extensiv", "Extensiv"],
    ["fairing", "Fairing"],
    ["ga4", "GA4"],
    ["google_ads", "Google Ads"],
    ["google_search_console", "Google Search Console"],
    ["google_sheets", "Google Sheets"],
    ["gorgias", "Gorgias"],
    ["impact_radius", "Impact Radius"],
    ["klaviyo", "Klaviyo"],
    ["loop_returns", "Loop Returns"],
    ["meta_ads", "Meta Ads"],
    ["northbeam", "Northbeam"],
    ["okendo", "Okendo"],
    ["postscript", "Postscript"],
    ["rivo", "Rivo"],
    ["roster", "Roster"],
    ["shopify", "Shopify"],
    ["snowflake", "Snowflake"],
    ["squarespace", "Squarespace"],
    ["tiktok_ads", "TikTok Ads"],
    ["veracore", "VeraCore"],
  ].map(([source = "", label = ""]) => ({ source, label, connections: false })),
};

const KEY_FORM: KeyForm = {
  source: "shopify",
  file: "shopify.json",
  sources: ["shopify"],
  hosts: ["the shop you enter.myshopify.com"],
  fields: [
    {
      name: "shop",
      label: "Shop",
      description: "The part of your admin address before .myshopify.com.",
      secret: false,
      kind: "text",
      required: true,
    },
    {
      name: "token",
      label: "Admin API access token",
      description: "In Shopify, under Settings, Apps, Develop apps.",
      secret: true,
      kind: "text",
      required: true,
    },
  ],
  key: { set: false },
};

const CHOICES = Object.values(LISTS).flatMap(({ models }) => models);

type Choice = NonNullable<AiModelsInput["regular"]>;

/** A model as chosen, named and priced as it was entered, or as its list has it. */
function chosen({ model: name, details }: Choice): AiChosenModel {
  const found = CHOICES.find((each) => each.model === name);
  const { name: title = name, price = null, reasoning = null } = { ...found, ...details };
  return { model: name, name: title, isDefault: false, price, reasoning, ready: true };
}

/** A provider's list, where a model whose details were entered since has them. */
function withEntered(list: AiModelList, entered: readonly Choice[]): AiModelList {
  const models = list.models.map((each) => {
    const details = entered.findLast(({ model: name }) => name === each.model)?.details;
    return details === undefined ? each : { ...each, ...details, known: true, entered: true };
  });
  return { ...list, models };
}

const thinkingAfter = (
  now: AiSettings["thinking"],
  { thinking, fastThinking }: AiModelsInput,
): AiSettings["thinking"] => ({
  regular: thinking ?? now.regular,
  fast: fastThinking === undefined ? now.fast : fastThinking,
});

/** Where chat stands after a change, once it is set up. */
const chatAfter = (enabled: boolean, { ready }: AiChosenModel): AiSettings["chat"] =>
  enabled ? (ready ? "on" : "needs_key") : "off";

/** The settings after ai.models.set, which takes a regular model first until chat is set up. */
function withModels(settings: AiSettings, change: AiModelsInput): AiSettings {
  const { regular, fast, routing = settings.routing.chosen, enabled = settings.enabled } = change;
  if (settings.chat === "not_set_up" && regular === undefined) {
    throw new ApiError("Choose the regular model first, which turns chat on.", {
      code: "conflict",
    });
  }
  const answers = settings.fast.ready && settings.typesafe.source !== "none";
  const next = regular ? chosen(regular) : settings.regular;
  return {
    ...settings,
    enabled,
    chat: chatAfter(enabled, next),
    regular: next,
    ...(fast ? { fast: chosen(fast) } : {}),
    routing: { chosen: routing, on: routing && answers },
    thinking: thinkingAfter(settings.thinking, change),
  };
}

/** Whether the server has its own key behind the saved one, for a provider or Jev. */
function isBehind({ providers, typesafe }: AiSettings, id: string): boolean {
  const key = id === "typesafe" ? typesafe : providers.find((each) => each.id === id)?.key;
  return key?.hostKeyBehind === true;
}

/** The settings with a provider's key, or Jev's, as it now stands. */
function withKey(settings: AiSettings, id: string, key: AiKeyStatus): AiSettings {
  if (id === "typesafe") {
    return { ...settings, typesafe: key };
  }
  const answers = settings.regular.model.startsWith(`${id}/`) && key.source !== "none";
  return {
    ...settings,
    ...(answers ? { regular: { ...settings.regular, ready: true } } : {}),
    ...(answers && settings.chat === "needs_key" ? { chat: "on" } : {}),
    providers: settings.providers.map((each) => (each.id === id ? { ...each, key } : each)),
  };
}

/** The settings after ai.provider.save: a new provider, or a changed one, whose key is gone. */
function withProvider(settings: AiSettings, input: AiProviderInput): AiSettings {
  const { id, name = "New provider", api = "openai-completions", baseUrl, keyless = false } = input;
  if (id === undefined) {
    const address = baseUrl ?? "";
    const added = { ...GATEWAY, id: "added", name, api, baseUrl: address, keyless, key: NONE };
    return { ...settings, providers: [...settings.providers, added] };
  }
  const providers = settings.providers.map((each) =>
    each.id === id ? { ...each, baseUrl: baseUrl ?? each.defaultBaseUrl ?? "", key: NONE } : each,
  );
  return { ...settings, providers };
}

function aiReplies(first: AiSettings): Partial<Api> {
  let settings = first;
  let sharing = true;
  let entered: readonly Choice[] = [];
  return {
    getAiSettings: async () => Promise.resolve(settings),
    getChatSharing: async () => Promise.resolve(sharing),
    setChatSharing: async (on) => {
      sharing = on;
      return Promise.resolve();
    },
    listAiModels: async (id) => {
      const problem = "It gives no list of its models.";
      const list = LISTS[id] ?? { provider: id, from: "dipper", problem, models: [] };
      return Promise.resolve(withEntered(list, entered));
    },
    setAiKey: async ({ provider: id, key: typed }) => {
      if (typed === "wrong") {
        throw new ApiError("Anthropic refused this key. Check that you copied all of it.", {
          code: "invalid_input",
        });
      }
      const key = { ...SAVED, ending: typed.slice(-4), setAt: "2026-11-10T14:00:00.000Z" };
      settings = withKey(settings, id, key);
      const note = "The gateway didn’t answer within 10 seconds.";
      return Promise.resolve(
        id === "acme-gateway"
          ? { provider: id, key, checked: false, note }
          : { provider: id, key, checked: true },
      );
    },
    removeAiKey: async (id) => {
      settings = withKey(settings, id, isBehind(settings, id) ? HOST_KEY : NONE);
      return Promise.resolve();
    },
    saveAiProvider: async (input) => {
      settings = withProvider(settings, input);
      return Promise.resolve();
    },
    removeAiProvider: async (id) => {
      const providers = settings.providers.filter((each) => each.id !== id);
      settings = { ...settings, providers };
      return Promise.resolve();
    },
    setAiModels: async (change) => {
      settings = withModels(settings, change);
      const choices = [change.regular, change.fast].flatMap((choice) => choice ?? []);
      entered = [...entered, ...choices.filter(({ details }) => details !== undefined)];
      return Promise.resolve(settings);
    },
    testAiModel: async (name) =>
      Promise.resolve({ model: name, ok: true, seconds: 1.24, costUsd: 0.00042 }),
  };
}

type PersonUsage = NonNullable<UsageStatus["people"]>[number];

/** The month after usage.limits.set. */
function withLimits(status: UsageStatus, change: UsageLimitsInput): UsageStatus {
  const { workspaceUsd = status.ceilingUsd, personUsd = status.perPersonUsd } = change;
  const own = new Map(change.people?.map(({ email, usd }) => [email, usd]));
  const limited = (each: PersonUsage): PersonUsage => {
    const before = each.ownLimit ? each.limitUsd : null;
    const now = own.get(each.person);
    const limit = now === undefined ? before : now;
    return { ...each, limitUsd: limit ?? personUsd, ownLimit: limit !== null };
  };
  const people = status.people?.map(limited);
  return {
    ...status,
    ceilingUsd: workspaceUsd,
    perPersonUsd: personUsd,
    ...(people === undefined ? {} : { people }),
  };
}

function usageReplies(first: UsageStatus): Partial<Api> {
  let status = first;
  return {
    usageStatus: async () => Promise.resolve(status),
    setUsageLimits: async (change) => {
      status = withLimits(status, change);
      return Promise.resolve(status);
    },
  };
}

type Source = SourceList["sources"][number];

const librarySource = (name: string, file: string, more: Partial<Source> = {}): Source => ({
  source: name,
  file,
  form: true,
  added: false,
  key: SET,
  cadences: ["daily"],
  needs: ["history_start"],
  takes: {},
  ...more,
});

/** What Acme's saved keys can load: Shopify's products are on, and one source needs a setting. */
const SOURCES: readonly Source[] = [
  librarySource("shopify_customers", "shopify.json"),
  librarySource("shopify_orders", "shopify.json"),
  librarySource("shopify_products", "shopify.json", { added: true, needs: [] }),
  librarySource("klaviyo", "klaviyo.json"),
  librarySource("klaviyo_audience", "klaviyo.json", { needs: ["history_start", "account"] }),
  librarySource("stripe", "stripe.json", { needs: [] }),
];

/** Turning sources on. Each is still loading when it is read again. */
function turnOnReplies(): Partial<Api> {
  const run = { id: "first-load", status: "running" } as const;
  return {
    listSources: async () => Promise.resolve({ sources: [...SOURCES] }),
    turnOnSource: async (name, historyStart) =>
      Promise.resolve({
        source: name,
        wrote: "",
        key: SET,
        next: "",
        load: {
          name: `${name}_load`,
          title: name,
          location: "sources",
          settings: [],
          schedules: [
            { name: `${name}_refresh`, title: "Keep up to date", when: "", cron: "", on: false },
          ],
          ...(historyStart === undefined ? {} : { byDay: true }),
        },
      }),
    loadSource: async () => Promise.resolve({ run }),
    loadSourceDays: async () =>
      Promise.resolve({
        historyLoad: {
          ...{ id: "days", status: "running", from: "2025-11-18", to: "2026-11-18" },
          ...{ days: 366, loaded: 0, failed: 0, canceled: 0 },
          startedAt: "2026-11-18T14:00:00.000Z",
        },
        alreadyLoaded: 0,
        runs: 53,
      }),
  };
}

function sourceReplies(first: SourceKeyList): Partial<Api> {
  let list = first;
  const set = (source: string, key: KeyStatus): void => {
    const connections = list.connections.map((each) =>
      each.source === source ? { ...each, key } : each,
    );
    list = { ...list, connections };
  };
  return {
    listSourceKeys: async () => Promise.resolve(list),
    getSourceKeyForm: async (source, name) =>
      Promise.resolve({ ...KEY_FORM, source, ...(name === undefined ? {} : { connection: name }) }),
    setSourceKey: async (source) => {
      set(source, SET);
      return Promise.resolve({ source, key: SET, reloaded: true });
    },
    nameSourceConnection: async (source, name, called) => {
      const connections = list.connections.map((each) => {
        if (each.source !== source || each.connection !== name) {
          return each;
        }
        const { connection_name: _before, ...rest } = each;
        const own = `${each.source_label} ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
        return called === null
          ? { ...rest, label: own }
          : { ...rest, label: `${each.source_label} · ${called}`, connection_name: called };
      });
      list = { ...list, connections };
      return Promise.resolve();
    },
    removeSourceKey: async (source) => {
      set(source, { set: false });
      return Promise.resolve();
    },
  };
}

const MAIL: ConnectionList["connections"][number] = {
  id: "klaviyo",
  title: "Klaviyo",
  url: "https://a.klaviyo.com/api",
  header: "Authorization: Klaviyo-API-Key {key}",
  reads: ["/campaign-values-reports"],
  savedBy: "maya@acme.com",
  savedAt: "2026-11-03T15:20:00.000Z",
  usedBy: ["workspace.campaign_results"],
};

/** One that makes changes, which an admin shared with a group. */
const ADS: ConnectionList["connections"][number] = {
  ...MAIL,
  id: "meta-ads",
  title: "Meta Ads",
  url: "https://graph.facebook.com/v25.0",
  header: "Authorization: Bearer {key}",
  reads: [],
  changes: true,
  users: { people: [], groups: ["marketing"] },
  usedBy: ["workspace.pause_weak_ads"],
};

/** The outside APIs functions reach, one of which has to be saved again. */
export const CONNECTIONS: ConnectionList = {
  connections: [MAIL, ADS],
  unreadable: ["gorgias"],
  canSave: true,
};

type ConnectionCalls = Pick<Api, "listConnections" | "saveConnection" | "removeConnection">;

function sampleConnections(): ConnectionCalls {
  let list = CONNECTIONS;
  const drop = (id: string): void => {
    list = {
      ...list,
      connections: list.connections.filter((each) => each.id !== id),
      unreadable: list.unreadable.filter((each) => each !== id),
    };
  };
  return {
    listConnections: async () => Promise.resolve(list),
    saveConnection: async ({ connection: id, title, url, header, reads, changes }) => {
      drop(id);
      const saved = {
        ...{ ...MAIL, id, title, url, header, reads: [...reads], usedBy: [] },
        ...(changes ? { changes } : {}),
      };
      list = { ...list, connections: [...list.connections, saved] };
      return Promise.resolve();
    },
    removeConnection: async (id) => {
      drop(id);
      return Promise.resolve();
    },
  };
}

/**
 * An Api whose AI settings, limits, and connection keys change as the page changes them. The key
 * "wrong" is refused, and one for Acme's gateway can't be checked.
 */
export function sampleAi(
  settings: AiSettings = AI_SETTINGS,
  usage: UsageStatus = USAGE,
  sources: SourceKeyList = SOURCE_KEYS,
): Partial<Api> {
  return {
    calendar: async () => Promise.resolve(CALENDAR),
    ...aiReplies(settings),
    ...usageReplies(usage),
    ...sourceReplies(sources),
    ...turnOnReplies(),
    ...sampleConnections(),
  };
}
