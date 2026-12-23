// Keeps the chat's agent in step with what admins choose in Settings → AI chat
// (concept/models-and-usage.md#setting-up-chat): opens it when a model is named and its provider has
// a key, and closes or reopens it when either changes, with no restart. Routes and schedules ask for
// the agent each time they need it.
import { openAgent, openAiAccess, type Agent, type AiAccess } from "@dipper/agent";
import {
  CommandError,
  fileAiKeys,
  readClientConfig,
  type AiSetup,
  type ChatOffReason,
  type Config,
  type Stores,
  type ThinkingLevel,
  type TokenStore,
} from "@dipper/core";
import { chatAgentOptions } from "./chat-agent.ts";
import { log, reportError } from "./telemetry/log.ts";
import { watchModelStreams } from "./telemetry/model-streams.ts";

export interface OpenChat {
  readonly agent: Agent;
  /** Aborted just before the agent closes, so event streams end and the page reads the status again. */
  readonly closing: AbortSignal;
}

export interface ChatHost {
  /** The chat as it is this moment, or undefined while it is off. Don't keep it between requests. */
  readonly now: () => OpenChat | undefined;
  /** Why chat is off, or undefined while it is on. */
  readonly reason: () => ChatOffReason | undefined;
  /** What the ai.* commands reach. Left out, Settings can't change this server's chat. */
  readonly setup?: AiSetup;
  readonly close: () => Promise<void>;
}

/** A chat that never changes, with an agent its caller closes. */
export function fixedChat(agent: Agent | undefined): ChatHost {
  const chat = agent === undefined ? undefined : { agent, closing: new AbortController().signal };
  return {
    now: () => chat,
    reason: () => (chat === undefined ? "not_set_up" : undefined),
    close: async () => Promise.resolve(),
  };
}

interface ChatHostOptions {
  readonly stores: Stores;
  readonly tokens?: TokenStore | undefined;
  /** The model the server was started with, which Settings then can't change. */
  readonly model?: string;
  readonly thinking?: ThinkingLevel;
}

/** What the agent would open with. Two equal plans need no reopening. */
interface Plan {
  readonly model: string | null;
  readonly reason?: ChatOffReason;
  /** The settings and connected providers the agent reads once, when it opens. */
  readonly fixed: string;
}

type Running = OpenChat & { readonly fixed: string; readonly close: () => Promise<void> };

function offReason(
  model: string | undefined,
  { enabled, lacksKey }: { enabled: boolean; lacksKey: boolean },
): ChatOffReason | undefined {
  if (model === undefined) {
    return "not_set_up";
  }
  if (!enabled) {
    return "off";
  }
  return lacksKey ? "no_key" : undefined;
}

function managerOf(config: Config, options: ChatHostOptions) {
  if (config.piAuthFile !== undefined) {
    return "personal";
  }
  return options.model === undefined ? "workspace" : "server";
}

/** Opens agents one at a time, each with its own watch on hosted OpenAI connections. */
function agentOpener(
  config: Config,
  options: ChatHostOptions,
  keys: ReturnType<typeof fileAiKeys> | undefined,
) {
  const { stores, tokens, model, thinking } = options;
  return async (fixed: string): Promise<Running> => {
    await using resources = new AsyncDisposableStack();
    const agent = await openAgent(config, {
      ...(model === undefined ? {} : { model }),
      ...(thinking === undefined ? {} : { thinking }),
      ...chatAgentOptions(config, stores, tokens),
      keys,
      observeOpenAI: (transport) => {
        const streams = watchModelStreams((fields) => {
          log("warn", "model_stream_interrupted", fields);
        }, transport);
        resources.defer(streams.close);
        return streams.fetch;
      },
    });
    resources.defer(async () => agent.close());
    const closing = new AbortController();
    resources.defer(() => {
      closing.abort();
    });
    const opened = resources.move();
    return { agent, fixed, closing: closing.signal, close: async () => opened.disposeAsync() };
  };
}

/** Reads what the settings and keys ask for now. */
function planner(config: Config, options: ChatHostOptions, access: AiAccess) {
  const managedBy = managerOf(config, options);
  return async (): Promise<Plan> => {
    const { models } = await readClientConfig(config.repoDir);
    const model = options.model ?? models?.primary;
    const lacksKey =
      model !== undefined && managedBy !== "personal" && (await access.lacksKey(model));
    const enabled = managedBy !== "workspace" || models?.enabled !== false;
    const off = offReason(model, { enabled, lacksKey });
    // Which providers have a key decides the fast model, so a change there reopens the agent too.
    const connected = (await access.providers()).map(({ id, key }) => [id, key.source !== "none"]);
    return {
      model: model ?? null,
      ...(off === undefined ? {} : { reason: off }),
      fixed: JSON.stringify([models, connected]),
    };
  };
}

/** Holds the one open agent, and opens, reopens, or closes it to fit the plan. */
function chatKeeper(plan: () => Promise<Plan>, open: (fixed: string) => Promise<Running>) {
  let running: Running | undefined;
  let reason: ChatOffReason | undefined = "not_running";
  let closed = false;
  const stop = async (why: ChatOffReason): Promise<void> => {
    const before = running;
    running = undefined;
    reason = why;
    await before?.close();
  };
  const fit = async (): Promise<void> => {
    if (closed) {
      return;
    }
    const next = await plan();
    if (next.reason !== undefined) {
      await stop(next.reason);
    } else if (running?.fixed !== next.fixed) {
      await stop("not_running");
      running = await open(next.fixed);
      reason = undefined;
    }
  };
  // One change at a time: two agents must never hold the same conversations.
  let turn: Promise<void> = Promise.resolve();
  const inOrder = async (work: () => Promise<void>): Promise<void> => {
    const mine = turn.then(work);
    turn = mine.catch(() => undefined);
    return mine;
  };
  return {
    now: () => running,
    reason: () => reason,
    fit: async () => inOrder(fit),
    close: async () =>
      inOrder(async () => {
        closed = true;
        await stop("not_running");
      }),
  };
}

const NO_FOLDER =
  "This server has no data folder to keep a key in. Whoever runs it sets DIPPER_DATA_DIR.";
const NOT_STARTED =
  "Your change is saved, but chat didn't start. Whoever runs Dipper can find why in its log.";

export async function openChatHost(config: Config, options: ChatHostOptions): Promise<ChatHost> {
  const managedBy = managerOf(config, options);
  const keys = config.dataDir === undefined ? undefined : fileAiKeys(config.dataDir);
  const access = await openAiAccess(keys);
  const plan = planner(config, options, access);
  const { now, reason, fit, close } = chatKeeper(plan, agentOpener(config, options, keys));
  const setup: AiSetup = {
    view: async () => {
      const [{ model }, providers] = await Promise.all([plan(), access.providers()]);
      const off = reason();
      const why = off === undefined ? {} : { reason: off };
      return { on: now() !== undefined, ...why, managedBy, model, providers };
    },
    saveKey: async (provider, key, email) => {
      if (keys === undefined) {
        throw new CommandError("not_set_up", NO_FOLDER);
      }
      await keys.save(provider, key, { setBy: email, setAt: new Date().toISOString() });
    },
    removeKey: async (provider) => keys?.remove(provider),
    test: access.test,
    apply: async () =>
      fit().catch((error: unknown) => {
        reportError("chat_open_failed", error);
        throw new CommandError("upstream", NOT_STARTED);
      }),
    alert: chatAgentOptions(config, options.stores).onAlert,
  };
  await fit().catch((error: unknown) => {
    // A bad setting stops chat, not the app: an admin needs the app to correct it. Whoever named
    // the model themselves is watching the start, so it fails.
    if (managedBy !== "workspace") {
      throw error;
    }
    reportError("chat_open_failed", error);
  });
  return { now, reason, setup, close };
}
