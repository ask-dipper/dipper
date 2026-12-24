// Dipper's in-app agent on Pi Durable (concept/agent-runtime.md). Pi is experimental, so every Pi
// import stays inside this package, and nothing it exports names a Pi type.
import {
  aiHostOf,
  aiKeysOf,
  aiNetworkOf,
  contextFor,
  heldLimitUsd,
  hostLimitUsd,
  jevModel,
  readClientConfig,
  type Config,
  type ThinkingLevel,
} from "@dipper/core";
import type { Agent, AgentSetup } from "./agent.ts";
import type { SupportWindow } from "./support/pi.ts";
import agentPackage from "../package.json" with { type: "json" };

export type { Agent } from "./agent.ts";
export { supportOperation } from "./support/operations.ts";
export { offered as supportCommandFor } from "./support/commands.ts";
export { jevJudge } from "./hooks/judge.ts";
export {
  ConversationNotFound,
  ApprovalRefused,
  SpeedRefused,
  ThinkingLevelRefused,
  FileRefused,
  ImagesNotSupported,
  ImageRefused,
  ModelNotReady,
  UsageCeilingReached,
} from "./errors.ts";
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
    onError = asksInstead,
    ...rest
  } = options;
  const localCodex = config.piAuthFile !== undefined;
  const { base, builtin } = await openModels(config.piAuthFile, installedModelsOnly, observeOpenAI);
  // Read each time, as contextFor reads it, so a raised limit counts at once.
  const clientOf = async () => readClientConfig(config.repoDir);
  const keys = aiKeysOf(config);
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
    localCodex,
    ultrafast: config.ultrafast === true,
    hostLimitUsd: hostLimitUsd(aiHost),
    heldLimitUsd: async () => heldLimitUsd({ aiKeys: keys, aiHost }),
    contextOf: contextOf ?? (async (email) => contextFor(config, email, { name: "chat" })),
    clientOf,
    ...(options.onError === undefined ? {} : { onError: options.onError }),
    ...rest,
  });
}

export type { Workspace as SupportWorkspace } from "./support/commands.ts";
export type { SupportWindow } from "./support/pi.ts";

/** Only the local support launcher loads Pi's developer CLI. */
export async function runSupportPi(id: string, launch: SupportWindow): Promise<void> {
  const support = await import("./support/pi.ts");
  await support.runSupportPi(id, launch);
}
