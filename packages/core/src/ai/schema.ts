// What Settings → AI chat shows and changes (concept/settings.md#workspace). The browser reads
// these too, so nothing here holds or names a key's value.
import Type, { type Static } from "typebox";

/**
 * The providers an admin can connect with an API key alone. Others need settings only an operator
 * has, such as a cloud account's, and still work from dipper.config.yaml and the server's settings.
 */
export const AI_PROVIDER_IDS = ["openai", "anthropic", "openrouter", "fireworks"] as const;

export const AiProviderId = Type.Union([
  Type.Literal("openai"),
  Type.Literal("anthropic"),
  Type.Literal("openrouter"),
  Type.Literal("fireworks"),
]);
export type AiProviderId = Static<typeof AiProviderId>;

/** Why chat can't answer: nothing is chosen, the provider has no key, an admin turned it off, or it didn't open. */
export const ChatOffReason = Type.Union([
  Type.Literal("not_set_up"),
  Type.Literal("no_key"),
  Type.Literal("off"),
  Type.Literal("not_running"),
]);
export type ChatOffReason = Static<typeof ChatOffReason>;

/** An AI model an admin can choose, with its list price. */
export const AiModel = Type.Object({
  id: Type.String({ description: "The model as provider/model." }),
  name: Type.String(),
  inputUsd: Type.Number({ description: "US dollars per million tokens read." }),
  outputUsd: Type.Number({ description: "US dollars per million tokens written." }),
  testUsd: Type.Number({ description: "About the most one connection test costs, in US dollars." }),
});
export type AiModel = Static<typeof AiModel>;

/** Whether a provider's key is set, and who saved it. Never the key. */
const AiKeyStatus = Type.Object({
  /** "workspace" when an admin saved it here, "server" when the operator set it. */
  source: Type.Union([Type.Literal("none"), Type.Literal("workspace"), Type.Literal("server")]),
  setBy: Type.Optional(Type.String()),
  setAt: Type.Optional(Type.String()),
});

export const AiProvider = Type.Object({
  id: AiProviderId,
  name: Type.String(),
  key: AiKeyStatus,
  models: Type.Array(AiModel),
  /** The model to start from, when Dipper has one it knows works well. */
  suggested: Type.Optional(Type.String()),
});
export type AiProvider = Static<typeof AiProvider>;

export const AiSetupView = Type.Object({
  /** Whether people can ask now. */
  on: Type.Boolean(),
  reason: Type.Optional(ChatOffReason),
  /** Who chooses the model: admins, the command that started the server, or a developer's own login. */
  managedBy: Type.Union([
    Type.Literal("workspace"),
    Type.Literal("server"),
    Type.Literal("personal"),
  ]),
  /** The model new conversations run on. Null when none is chosen. */
  model: Type.Union([Type.String(), Type.Null()]),
  providers: Type.Array(AiProvider),
  /** The workspace's monthly ceiling in US dollars. Null when there is none. */
  ceilingUsd: Type.Union([Type.Number(), Type.Null()]),
});
export type AiSetupView = Static<typeof AiSetupView>;

/** Why a connection test failed, as a category. A provider's own words can quote part of a key. */
export const AiTestProblem = Type.Union([
  Type.Literal("no_key"),
  Type.Literal("key_refused"),
  Type.Literal("model_refused"),
  Type.Literal("limit"),
  Type.Literal("unreachable"),
]);
export type AiTestProblem = Static<typeof AiTestProblem>;

export const AiTestResult = Type.Object({
  ok: Type.Boolean(),
  problem: Type.Optional(AiTestProblem),
  costUsd: Type.Number({ description: "What the test cost, at list price." }),
});
export type AiTestResult = Static<typeof AiTestResult>;
