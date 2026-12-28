// Dipper's in-app agent on Pi Durable (concept/agent-runtime.md). Pi is experimental, so every Pi
// import stays inside this package, and nothing it exports names a Pi type.
import {
  accessLacks,
  accessLists,
  type AccountStore,
  aiHostOf,
  aiKeysOf,
  aiNetworkOf,
  contextFor,
  heldLimitUsd,
  hostLimitUsd,
  isRoutineKey,
  jevModel,
  managedBy,
  readClientConfig,
  routineName,
  type Config,
  type Keychain,
  type ThinkingLevel,
} from "@dipper/core";
import type { Agent, AgentSetup } from "./agent.ts";
import type { Workspace } from "./conversations/access.ts";
import agentPackage from "../package.json" with { type: "json" };

export type { Agent } from "./agent.ts";
export { jevJudge } from "./hooks/judge.ts";
export { ConversationNotFound, ModelNotReady } from "./errors.ts";
export type { HistoryItem, OpenQuestions } from "./browser.ts";
export type { AgentEvent, CommandRun } from "./types.ts";

/** The pinned Pi Durable version, which an eval report names (concept/evals.md). */
export const piDurableVersion: string = agentPackage.dependencies["@earendil-works/pi-durable"];

export interface AgentOptions extends Partial<
  Pick<
    AgentSetup,
    | "experimentInstructions"
    | "contextOf"
    | "ledger"
    | "feedback"
    | "onAlert"
    | "onError"
    | "tracer"
    | "onCommand"
    | "routines"
  >
> {
  /**
   * The AI model, as provider/model, such as openai-codex/gpt-6.2-sol on a developer's machine.
   * Left out, the client's primary model from dipper.config.yaml, as it is at each message.
   */
  readonly model?: string;
  /** People's accounts, for the names in shared chats. Unset where nobody signs in. */
  readonly accounts?: (() => Promise<Pick<AccountStore, "profile"> | undefined>) | undefined;
  /** Where admins' saved AI keys are. Unset where nobody signs in. */
  readonly keychain?: Keychain | undefined;
  /**
   * Default thinking level for new conversations, clamped to the model. Left out,
   * dipper.config.yaml's models.thinking, or high.
   */
  readonly thinking?: ThinkingLevel;
  /** Use only installed model definitions in Acme experiments. */
  readonly installedModelsOnly?: boolean;
  /** The server can observe connection failures on hosted OpenAI responses. */
  readonly observeOpenAI?: (transport: typeof globalThis.fetch) => typeof globalThis.fetch;
}

/** A judge that couldn't decide has the write ask, which handles the failure: nothing to raise. */
const asksInstead = (): void => undefined;

/** What access.yaml and the settings say of who may be in which chat. */
const workspaceOf = (
  { repoDir }: Config,
  { accounts }: Pick<AgentOptions, "accounts">,
): Workspace => ({
  // Settings nobody can read allow nothing.
  sharing: async () =>
    (await readClientConfig(repoDir).catch(() => undefined))?.sharedChats ?? false,
  lists: async (email) => accessLists(repoDir, email),
  managed: async (email) => managedBy(repoDir, email),
  lacks: async (emails) => accessLacks(repoDir, emails),
  nameOf: async (email) =>
    isRoutineKey(email)
      ? routineName(repoDir, email)
      : (await accounts?.())?.profile(email).then((profile) => profile?.name),
});

/**
 * Opens the agent: its conversations in DIPPER_DATA_DIR, or in memory without it, and the AI
 * models the options or the client's config name, which it reads again as an admin changes them. It
 * opens with no model chosen too, and `available` says so. Resumes any run a last process left
 * unfinished.
 */
export async function openAgent(config: Config, options: AgentOptions = {}): Promise<Agent> {
  const [{ startAgent }, { openModels, openStorage }, { openSettings }] = await Promise.all([
    import("./agent.ts"),
    import("./setup.ts"),
    import("./models/live-settings.ts"),
  ]);
  const {
    model: pinnedModel,
    thinking,
    installedModelsOnly,
    observeOpenAI,
    contextOf,
    keychain,
    onError = asksInstead,
    ...rest
  } = options;
  const localCodex = config.piAuthFile !== undefined;
  const { base, builtin } = await openModels(config.piAuthFile, installedModelsOnly, observeOpenAI);
  // Read each time, as contextFor reads it, so a raised limit counts at once.
  const clientOf = async () => readClientConfig(config.repoDir);
  const keys = aiKeysOf(config, { keychain });
  const aiHost = aiHostOf(config);
  const live = await openSettings({
    read: clientOf,
    keys,
    network: aiNetworkOf(config),
    base,
    builtin,
    localCodex,
    jev: config.decisions?.model ?? jevModel(),
    pinnedModel,
    thinking,
    onError,
    onAlert: options.onAlert,
  });
  return startAgent({
    storage: await openStorage(config.dataDir),
    models: live.models,
    live,
    ...live.now(),
    hostLimitUsd: hostLimitUsd(aiHost),
    heldLimitUsd: async () => heldLimitUsd({ aiKeys: keys, aiHost }),
    contextOf:
      contextOf ??
      (async (email) => ({
        ...(await contextFor(config, email, { name: "chat" })),
        aiKeys: keys,
      })),
    clientOf,
    workspace: workspaceOf(config, options),
    ...(options.onError === undefined ? {} : { onError: options.onError }),
    ...rest,
  });
}
