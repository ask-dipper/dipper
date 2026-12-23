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
  type Context,
  type FeedbackStore,
  type RoutineStore,
  type ThinkingLevel,
  type UsageLedger,
} from "@dipper/core";
import type { Agent } from "./agent.ts";
import type { SupportWindow } from "./support/pi.ts";
import agentPackage from "../package.json" with { type: "json" };
import type { CommandRun, StepTracer, UsageAlert } from "./types.ts";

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
export type { AgentEvent, CommandRun, UsageAlert, UsageTotals } from "./types.ts";

/** The pinned Pi Durable version, which an eval report names (concept/evals.md). */
export const piDurableVersion: string = agentPackage.dependencies["@earendil-works/pi-durable"];

export interface AgentOptions {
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
  /** An extra prompt section for controlled Acme experiments only. */
  readonly experimentInstructions?: string;
  /** Use only installed model definitions in Acme experiments. */
  readonly installedModelsOnly?: boolean;
  /** The server can observe connection failures on hosted OpenAI responses. */
  readonly observeOpenAI?: (transport: typeof globalThis.fetch) => typeof globalThis.fetch;
  /** A person's command context. Left out, built from the config as the CLI builds it. */
  readonly contextOf?: (email: string) => Promise<Context>;
  /**
   * The usage ledger each run's AI model use is written to, such as the stack's stores' ledger.
   * Left out, nothing is recorded and no spending limit applies.
   */
  readonly ledger?: UsageLedger;
  /**
   * Where the agent reports a question the Cube model can't answer, such as the stack's stores'
   * feedback. Left out, the agent has no tool to report with.
   */
  readonly feedback?: Pick<FeedbackStore, "reportGap">;
  /**
   * Told when the month's spend crosses 80% or 100% of fair use, or a limit, for the host to
   * log and report. The package itself prints nothing.
   */
  readonly onAlert?: (alert: UsageAlert) => void;
  /**
   * Where a failure in the background goes, such as a run that couldn't be recorded, for the host
   * to log and report. Left out, it is thrown on its own, which ends a process that doesn't catch
   * it.
   */
  readonly onError?: (error: unknown) => void;
  /**
   * Where each run's steps go as a trace, in whatever backend the host adds: the run, its AI model
   * calls, and its tool calls, never their words. Left out, nowhere.
   */
  readonly tracer?: StepTracer | undefined;
  /**
   * Told of each command the agent ran, with its input and result, as the evals check them
   * (concept/evals.md). They hold the person's data, so a host never logs or keeps them.
   */
  readonly onCommand?: (run: CommandRun) => void;
  /** Each person's routines, so deleting a conversation pauses any routine targeting it. */
  readonly routines?: RoutineStore | undefined;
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
