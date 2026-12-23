// Dipper's in-app agent on Pi Durable (concept/agent-runtime.md). Pi is experimental, so every Pi
// import stays inside this package, and nothing it exports names a Pi type.
import {
  contextFor,
  DEFAULT_PRIMARY_MODEL,
  readClientConfig,
  type Config,
  type ThinkingLevel,
  typesafeDecider,
} from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";
import type { Agent, AgentSetup } from "./agent.ts";
import type { SupportWindow } from "./support/pi.ts";
import agentPackage from "../package.json" with { type: "json" };
import { jevJudge } from "./hooks/judge.ts";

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
  UsageCeilingReached,
} from "./errors.ts";
export type { HistoryItem, OpenQuestions } from "./browser.ts";
export type { AgentEvent, CommandRun, UsageAlert, UsageTotals } from "./types.ts";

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
   * Left out, the client's primary model from dipper.config.yaml.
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

/** Default fast model for routing and dashboard summaries. */
const FAST_MODEL_ID = "gpt-6-luna";
const DEFAULT_FAST_MODEL = `openai/${FAST_MODEL_ID}`;

/** A judge that couldn't decide has the write ask, which handles the failure: nothing to raise. */
const asksInstead = (): void => undefined;

type ClientModels = Awaited<ReturnType<typeof readClientConfig>>["models"];

function summaryModel(
  models: Models,
  configured: ClientModels,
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

function routerOption(
  models: ClientModels,
  explicitModel: string | undefined,
  decide: ReturnType<typeof typesafeDecider>,
) {
  if (explicitModel !== undefined || models === undefined) {
    return undefined;
  }
  if (models.fast === undefined && models.router === undefined) {
    return undefined;
  }
  return {
    fast: models.fast ?? DEFAULT_FAST_MODEL,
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
  onError: AgentOptions["onError"] = asksInstead,
) {
  if (decisions === undefined) {
    return {};
  }
  const decide = typesafeDecider(decisions);
  const router = routerOption(models, explicitModel, decide);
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
    openModels(config.piAuthFile, options.installedModelsOnly, options.observeOpenAI),
  ]);
  const {
    model: _named,
    thinking: _thinking,
    installedModelsOnly: _installed,
    observeOpenAI: _observe,
    contextOf,
    ...rest
  } = options;
  const localCodex = config.piAuthFile !== undefined;
  return startAgent({
    storage,
    models,
    model,
    summaryModel: summaryModel(models, client.models, model, localCodex),
    ...thinkingDefaults(client.models, options.thinking),
    localCodex,
    ultrafast: config.ultrafast === true,
    contextOf: contextOf ?? (async (email) => contextFor(config, email, { name: "chat" })),
    // Read each time, as contextFor reads it, so a raised ceiling counts at once.
    clientOf: async () => readClientConfig(config.repoDir),
    ...decisionsFor(config, client.models, options.model, options.onError),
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
