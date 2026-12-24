// What the ai.* commands take and return (concept/models-and-usage.md#providers-and-keys), kept
// apart from the code that reads keys so the browser can draw the page. No schema here can hold a
// key on its way out: a key only ever goes in, through ai.key.set.
import Type, { type Static, type TSchema } from "typebox";
import { ThinkingLevel } from "../chat/thinking.ts";
import { strict } from "../strict.ts";

const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

/** The request formats a provider can speak. */
export const AiApi = Type.Enum(["openai-responses", "openai-completions", "anthropic-messages"], {
  description:
    "The request format the provider speaks: openai-responses, openai-completions (most OpenAI-compatible servers), or anthropic-messages.",
});
export type AiApi = Static<typeof AiApi>;

export const ProviderId = Type.String({
  pattern: "^[a-z][a-z0-9-]{0,39}$",
  description:
    "The provider's name in model names, such as anthropic in anthropic/claude-<version>.",
});

/** TypeSafe, which serves Jev. It holds a key like a provider's and serves no chat models. */
export const TYPESAFE = "typesafe";

/** Where Jev's key goes. */
export const TYPESAFE_ORIGIN = "https://api.typesafe.ai";

/** An AI model as provider/model. */
export const AiModelName = Type.String({
  pattern: "^[a-z0-9][a-z0-9-]*/\\S+$",
  maxLength: 200,
  description: "An AI model as provider/model, such as anthropic/claude-<version>.",
});

const UsdPerMillion = Type.Number({ minimum: 0, maximum: 10_000 });

/** US dollars for a million tokens. Zero is a model that costs nothing, such as one you host. */
export const AiPrice = Type.Object(
  {
    input: UsdPerMillion,
    output: UsdPerMillion,
    cacheRead: Type.Optional(UsdPerMillion),
    cacheWrite: Type.Optional(UsdPerMillion),
  },
  { ...strict, description: "US dollars per million tokens. Limits count spend with it." },
);
export type AiPrice = Static<typeof AiPrice>;

/** What Dipper needs to know of a model that its own catalog doesn't. */
export const AiModelDetails = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    contextWindow: Type.Optional(Type.Integer({ minimum: 1000, maximum: 100_000_000 })),
    maxOutput: Type.Optional(Type.Integer({ minimum: 256, maximum: 10_000_000 })),
    images: Type.Optional(Type.Boolean({ description: "Whether it reads images." })),
    reasoning: Type.Optional(Type.Boolean({ description: "Whether it takes a thinking level." })),
    price: AiPrice,
  },
  strict,
);
export type AiModelDetails = Static<typeof AiModelDetails>;

/** One model a provider offers, for the picker. */
export const AiModel = Type.Object({
  model: AiModelName,
  name: Type.String(),
  contextWindow: OrNull(Type.Integer()),
  maxOutput: OrNull(Type.Integer()),
  images: OrNull(Type.Boolean()),
  reasoning: OrNull(Type.Boolean()),
  price: OrNull(AiPrice),
  known: Type.Boolean({
    description:
      "Whether Dipper knows its price and limits. False: ai.models.set needs them in details.",
  }),
  entered: Type.Optional(
    Type.Boolean({
      description:
        "True when an admin typed its details, since Dipper's own catalog doesn't have the model.",
    }),
  ),
});
export type AiModel = Static<typeof AiModel>;

export const AiModelList = Type.Object({
  provider: ProviderId,
  from: Type.Enum(["provider", "dipper"], {
    description:
      "provider: read from the provider just now. dipper: the provider gave no list, so these are the models Dipper knows.",
  }),
  problem: Type.Optional(
    Type.String({ description: "Why the provider gave no list, in plain words." }),
  ),
  models: Type.Array(AiModel),
});
export type AiModelList = Static<typeof AiModelList>;

/** Where a provider's key comes from, without the key. */
export const AiKeyStatus = Type.Object({
  source: Type.Enum(["saved", "server", "none", "unreadable"], {
    description:
      "saved: entered in Dipper. server: set on the server by whoever hosts Dipper. none: no key. unreadable: saved, but it must be entered again, since the server's secret or the provider's address changed.",
  }),
  setBy: Type.Optional(Type.String()),
  setAt: Type.Optional(Type.String({ description: "When, as an ISO instant." })),
  ending: Type.Optional(
    Type.String({ maxLength: 4, description: "The saved key's last four characters." }),
  ),
  hostKeyBehind: Type.Optional(
    Type.Literal(true, {
      description:
        "Set for a saved key when the server has its own for the address, which Dipper goes back to once the saved one is removed.",
    }),
  ),
});
export type AiKeyStatus = Static<typeof AiKeyStatus>;

export const AiRole = Type.Enum(["primary", "fast", "fallback"]);
export type AiRole = Static<typeof AiRole>;

export const AiProvider = Type.Object({
  id: ProviderId,
  name: Type.String(),
  custom: Type.Boolean({ description: "Added by an admin, not one Dipper comes with." }),
  api: OrNull(AiApi),
  baseUrl: Type.String({ description: "Where its requests go." }),
  defaultBaseUrl: Type.Optional(
    Type.String({ description: "For one Dipper comes with, its own address." }),
  ),
  keyless: Type.Boolean({ description: "A custom provider that takes no key." }),
  key: AiKeyStatus,
  keysUrl: Type.Optional(Type.String({ description: "Where a person makes a key." })),
  uses: Type.Array(AiRole, { description: "The roles whose model is this provider's." }),
});
export type AiProvider = Static<typeof AiProvider>;

export const AiChosenModel = Type.Object({
  model: AiModelName,
  name: Type.String(),
  isDefault: Type.Boolean({ description: "Dipper's default, since nobody chose one." }),
  price: OrNull(AiPrice),
  reasoning: Type.Union([Type.Boolean(), Type.Null()], {
    description: "Whether it takes a thinking level. Null: Dipper can't tell.",
  }),
  ready: Type.Boolean({ description: "Whether its provider has what it needs to answer." }),
});
export type AiChosenModel = Static<typeof AiChosenModel>;

const CHAT_OFF_REASONS = ["not_set_up", "off"] as const;

/** Why there is no chat: nobody chose an AI model yet, or an admin turned it off. */
export const ChatOffReason = Type.Enum([...CHAT_OFF_REASONS]);
export type ChatOffReason = Static<typeof ChatOffReason>;

/** Everything the page shows of the workspace's AI, with no key in it. */
export const AiSettings = Type.Object({
  chat: Type.Enum(["on", ...CHAT_OFF_REASONS, "needs_key"], {
    description:
      "on: chat can answer. not_set_up: nobody chose a model yet. off: an admin turned chat off. needs_key: the regular model's provider has no key.",
  }),
  enabled: Type.Boolean({
    description:
      "False once an admin turned chat off. A model the server was started with answers all the same.",
  }),
  pinnedModel: Type.Optional(
    Type.String({
      description:
        "The model the server was started with, which overrides the chosen ones until whoever hosts Dipper removes it.",
    }),
  ),
  regular: AiChosenModel,
  fast: AiChosenModel,
  routing: Type.Object({
    on: Type.Boolean({ description: "Whether simple conversations go to the fast model." }),
    chosen: Type.Boolean({
      description:
        "Whether it is turned on. It works only once TypeSafe has a key and the fast model can answer.",
    }),
  }),
  thinking: Type.Object({ regular: ThinkingLevel, fast: OrNull(ThinkingLevel) }),
  providers: Type.Array(AiProvider),
  typesafe: AiKeyStatus,
  canSaveKeys: Type.Boolean({
    description:
      "Whether this Dipper can keep a key for this person: they are signed in, and the server has sign-in and a data folder.",
  }),
});
export type AiSettings = Static<typeof AiSettings>;

/** What ai.key.set takes. `baseUrl` is the address the form showed, so a changed one is refused. */
export const AiKeyInput = Type.Object(
  {
    provider: ProviderId,
    key: Type.String({ minLength: 1, maxLength: 4096 }),
    baseUrl: Type.String({ description: "The address the form showed the person." }),
  },
  strict,
);

export const AiKeySaved = Type.Object({
  provider: ProviderId,
  key: AiKeyStatus,
  checked: Type.Boolean({
    description: "Whether the provider accepted the key. False: it couldn't be asked.",
  }),
  note: Type.Optional(Type.String({ description: "Why it couldn't be asked, in plain words." })),
});
export type AiKeySaved = Static<typeof AiKeySaved>;

/** What ai.provider.save takes: a new custom provider, or a new address for any provider. */
export const AiProviderInput = Type.Object(
  {
    id: Type.Optional(ProviderId),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
    api: Type.Optional(AiApi),
    baseUrl: OrNull(
      Type.String({
        maxLength: 500,
        description:
          "Its address, such as https://ai.acme.com/v1. Null puts a provider Dipper comes with back on its own address.",
      }),
    ),
    keyless: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type AiProviderInput = Static<typeof AiProviderInput>;

const Choice = Type.Object({ model: AiModelName, details: Type.Optional(AiModelDetails) }, strict);

/** What ai.models.set takes. A field left out stays as it is; null goes back to the default. */
export const AiModelsInput = Type.Object(
  {
    regular: Type.Optional(OrNull(Choice)),
    fast: Type.Optional(OrNull(Choice)),
    routing: Type.Optional(
      Type.Boolean({ description: "Whether simple conversations go to the fast model." }),
    ),
    thinking: Type.Optional(OrNull(ThinkingLevel)),
    fastThinking: Type.Optional(OrNull(ThinkingLevel)),
    enabled: Type.Optional(
      Type.Boolean({
        description:
          "False turns AI chat off for everyone: no new messages, routines, or app summaries. Conversations, models, keys, and limits stay. True turns it on again.",
      }),
    ),
  },
  strict,
);
export type AiModelsInput = Static<typeof AiModelsInput>;

export const AiModelTested = Type.Object({
  model: AiModelName,
  ok: Type.Boolean(),
  seconds: Type.Number(),
  costUsd: Type.Number(),
  problem: Type.Optional(Type.String({ description: "What went wrong, in plain words." })),
});
export type AiModelTested = Static<typeof AiModelTested>;
