// Dipper's in-app agent on Pi Durable (concept/agent-runtime.md). Pi is experimental, so every Pi
// import stays inside this package, and nothing it exports names a Pi type.
import {
  type AiKeys,
  contextFor,
  DEFAULT_PRIMARY_MODEL,
  readClientConfig,
  type Config,
  type Context,
  type FeedbackStore,
  type RoutineStore,
  type ThinkingLevel,
  typesafeDecider,
  type UsageLedger,
} from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import type { Agent } from "./agent.ts";
import { lacksKey } from "./provider-key.ts";
import type { AiAccess } from "./providers.ts";
import type { SupportWindow } from "./support/pi.ts";
import agentPackage from "../package.json" with { type: "json" };
import type { CommandRun, StepTracer, UsageAlert } from "./types.ts";
import { jevJudge } from "./hooks/judge.ts";

export type { Agent } from "./agent.ts";
export type { AiAccess } from "./providers.ts";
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
  UsageCeilingReached,
} from "./errors.ts";
export type { HistoryItem, OpenQuestions } from "./browser.ts";
export type { AgentEvent, CommandRun, UsageAlert, UsageTotals } from "./types.ts";

/** The pinned Pi Durable version, which an eval report names (concept/evals.md). */
export const piDurableVersion: string = agentPackage.dependencies["@earendil-works/pi-durable"];

export interface AgentOptions {
  /**
   * The AI model, as provider/model, such as openai-codex/gpt-6.2-sol on a developer's machine.
   * Left out, the client's primary model from dipper.config.yaml.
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
  /** The provider keys admins saved in Settings. Left out, only the server's own settings count. */
  readonly keys?: Pick<AiKeys, "read"> | undefined;
  /** A person's command context. Left out, built from the config as the CLI builds it. */
  readonly contextOf?: (email: string) => Promise<Context>;
  /**
   * The usage ledger each run's AI model use is written to, such as the stack's stores' ledger.
   * Left out, nothing is recorded and the client's ceiling isn't applied.
   */
  readonly ledger?: UsageLedger;
  /**
   * Where the agent reports a question the Cube model can't answer, such as the stack's stores'
   * feedback. Left out, the agent has no tool to report with.
   */
  readonly feedback?: Pick<FeedbackStore, "reportGap">;
  /**
   * Told when the month's spend crosses 80% or 100% of fair use, or the ceiling, for the host to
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

/** Default fast model for routing and dashboard summaries. */
const FAST_MODEL_ID = "gpt-6-luna";
const DEFAULT_FAST_MODEL = `openai/${FAST_MODEL_ID}`;

/** A judge that couldn't decide has the write ask, which handles the failure: nothing to raise. */
const asksInstead = (): void => undefined;

type ClientModels = Awaited<ReturnType<typeof readClientConfig>>["models"];

/**
 * The fast model: the client's, or Dipper's default. One whose provider has no key can't answer, as
 * when an admin connects only Anthropic, so the primary model does its work.
 */
async function fastModel(
  models: Models,
  configured: ClientModels,
  primary: string,
): Promise<string> {
  const fast = configured?.fast ?? DEFAULT_FAST_MODEL;
  return (await lacksKey(models, fast)) ? primary : fast;
}

async function summaryModel(
  models: Models,
  configured: ClientModels,
  primary: string,
  localCodex: boolean,
): Promise<string> {
  if (!localCodex) {
    return fastModel(models, configured, primary);
  }
  if (configured?.fast !== undefined) {
    return configured.fast;
  }
  if (!primary.startsWith("openai-codex/")) {
    return DEFAULT_FAST_MODEL;
  }
  // Pi's local login doesn't supply an OpenAI API key. Its offline catalog can lag web:chat.
  const fast = [FAST_MODEL_ID, "gpt-6.2-sol", "gpt-6.1-sol"].find(
    (id) => models.getModel("openai-codex", id)?.input.includes("text") === true,
  );
  return fast === undefined ? primary : `openai-codex/${fast}`;
}

function routerOption(
  models: ClientModels,
  explicitModel: string | undefined,
  fast: string,
  decide: ReturnType<typeof typesafeDecider>,
) {
  if (explicitModel !== undefined || models === undefined) {
    return undefined;
  }
  if (models.fast === undefined && models.router === undefined) {
    return undefined;
  }
  return {
    fast,
    sampleRate: models.router?.sampleRate,
    threshold: models.router?.threshold,
    decide,
  };
}

/** The TypeSafe key enables write checks, and Turn-1 model routing when models.fast or models.router is set. */
function decisionsFor(
  { decisions }: Config,
  models: ClientModels,
  explicitModel: string | undefined,
  fast: string,
  onError: AgentOptions["onError"] = asksInstead,
) {
  if (decisions === undefined) {
    return {};
  }
  const decide = typesafeDecider(decisions);
  const router = routerOption(models, explicitModel, fast, decide);
  return {
    judge: jevJudge(decide, onError),
    ...(router === undefined ? {} : { router }),
  };
}

function thinkingDefaults(models: ClientModels, override: AgentOptions["thinking"]) {
  const thinking = override ?? models?.thinking;
  const fastThinking = override ?? models?.fastThinking;
  return {
    ...(thinking === undefined ? {} : { thinking }),
    ...(fastThinking === undefined ? {} : { fastThinking }),
  };
}

/**
 * Opens the agent: its conversations in DIPPER_DATA_DIR, or in memory without it, and the AI
 * model the options or the client's config name. Resumes any run a last process left unfinished.
 */
export async function openAgent(config: Config, options: AgentOptions = {}): Promise<Agent> {
  const client = await readClientConfig(config.repoDir);
  const model = options.model ?? client.models?.primary ?? DEFAULT_PRIMARY_MODEL;
  const [{ startAgent }, { openModels, openStorage }] = await Promise.all([
    import("./agent.ts"),
    import("./setup.ts"),
  ]);
  const [storage, models] = await Promise.all([
    openStorage(config.dataDir),
    openModels(config.piAuthFile, options.installedModelsOnly, options.observeOpenAI, options.keys),
  ]);
  const {
    model: _named,
    thinking: _thinking,
    installedModelsOnly: _installed,
    observeOpenAI: _observe,
    keys: _keys,
    contextOf,
    ...rest
  } = options;
  const localCodex = config.piAuthFile !== undefined;
  const fast = await fastModel(models, client.models, model);
  return startAgent({
    storage,
    models,
    model,
    summaryModel: await summaryModel(models, client.models, model, localCodex),
    ...thinkingDefaults(client.models, options.thinking),
    localCodex,
    ultrafast: config.ultrafast === true,
    contextOf: contextOf ?? (async (email) => contextFor(config, email, { name: "chat" })),
    // Read each time, as contextFor reads it, so a raised ceiling counts at once.
    clientOf: async () => readClientConfig(config.repoDir),
    ...decisionsFor(config, client.models, options.model, fast, options.onError),
    ...rest,
  });
}

/** What Settings → AI chat reads of the AI providers, and its connection test. */
export async function openAiAccess(keys?: Pick<AiKeys, "read" | "note">): Promise<AiAccess> {
  const [{ aiAccess }, { openModels }] = await Promise.all([
    import("./providers.ts"),
    import("./setup.ts"),
  ]);
  return aiAccess(await openModels(undefined, false, undefined, keys), keys);
}

export type { Workspace as SupportWorkspace } from "./support/commands.ts";
export type { SupportWindow } from "./support/pi.ts";

/** Only the local support launcher loads Pi's developer CLI. */
export async function runSupportPi(id: string, launch: SupportWindow): Promise<void> {
  const support = await import("./support/pi.ts");
  await support.runSupportPi(id, launch);
}
