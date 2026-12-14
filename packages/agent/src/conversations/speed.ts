import { CommandError, DEFAULT_THINKING_LEVEL, type Context } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Model, Models } from "@earendil-works/pi-ai";
import { clampThinkingLevel, hasApi } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";
import {
  GenerationTask,
  ProviderDoc,
  defineExtension,
  hook,
  type Conversation,
  type Extension,
  type ModelRef,
} from "@earendil-works/pi-durable";
import {
  ConversationNotFound,
  createConversation,
  findConversation,
  openProviderSession,
  personKey,
  type Store,
} from "./conversations.ts";
import { InfoDoc } from "./docs.ts";
import { checkThinkingLevel, defaultThinkingOf } from "./thinking.ts";
import type { ConversationSummary, Speed } from "../browser.ts";
import type { CreateConversationOptions } from "../types.ts";
import { SpeedRefused } from "../errors.ts";

const context = BACKGROUND_CONTEXT;

function isCodex(model: Model<string> | undefined): model is Model<"openai-codex-responses"> {
  return model?.provider === "openai-codex" && hasApi(model, "openai-codex-responses");
}

function selectedStore(store: Store, models: Models, id: string | undefined): Store {
  if (id === undefined) {
    return store;
  }
  if (store.modelIds?.includes(id) !== true) {
    throw new Error("Unavailable chat model.");
  }
  const model = { ...store.model, modelId: id };
  return { ...store, model, thinking: defaultThinkingOf(models, model, DEFAULT_THINKING_LEVEL) };
}

/**
 * The Codex models OpenAI serves at Ultrafast
 * (https://developers.openai.com/api/docs/guides/ultrafast-mode). Pi's list of models doesn't say,
 * so a model that gains Ultrafast is added here.
 */
const ULTRAFAST_MODELS: ReadonlySet<string> = new Set([
  "gpt-6.2-astra",
  "gpt-6.2-sol",
  "gpt-6.1-sol",
  "gpt-6-astra",
]);

/**
 * The speeds a model's provider offers, slowest first: empty when there is no choice. Every local
 * Codex model has Fast, OpenAI's priority tier, and the ones OpenAI lists also have Ultrafast,
 * which Dipper offers only where its settings turn it on (DIPPER_ULTRAFAST).
 */
function speedsOf(model: Model<string> | undefined, ultrafast: boolean): readonly Speed[] {
  if (!isCodex(model)) {
    return [];
  }
  return ultrafast && ULTRAFAST_MODELS.has(model.id)
    ? ["standard", "fast", "ultrafast"]
    : ["standard", "fast"];
}

/** A conversation's speed. One saved before Ultrafast existed says only whether it is Fast. */
function savedSpeed(info: { readonly speed?: Speed; readonly fast?: boolean } | undefined): Speed {
  return info?.speed ?? (info?.fast === true ? "fast" : "standard");
}

/** The saved speed, or Standard when the model no longer offers it. */
function offeredSpeed(info: Parameters<typeof savedSpeed>[0], offered: readonly Speed[]): Speed {
  const speed = savedSpeed(info);
  return offered.includes(speed) ? speed : "standard";
}

async function saveSpeed(conversation: Conversation, email: string, speed: Speed): Promise<void> {
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    if (info.owner !== personKey(email)) {
      throw new ConversationNotFound(String(conversation.id));
    }
    info.speed = speed;
    delete info.fast;
    if (speed !== "standard") {
      await openProviderSession(tx, conversation.id);
    }
  }, context);
}

type ContextOf = (email: string) => Promise<Pick<Context, "person">>;

async function isDeveloper(contextOf: ContextOf, email: string): Promise<boolean> {
  try {
    return (await contextOf(email)).person.role === "developer";
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return false;
    }
    throw error;
  }
}

export interface SpeedConversations {
  readonly create: (
    email: string,
    options?: CreateConversationOptions,
  ) => Promise<ConversationSummary>;
  /** The speeds the person can choose for a new conversation, slowest first. Empty for no choice. */
  readonly speeds: (email: string) => Promise<readonly Speed[]>;
  readonly setSpeed: (email: string, id: string, speed: Speed) => Promise<void>;
  readonly setting: (
    email: string,
    conversation: Conversation,
  ) => Promise<{ readonly speed: Speed; readonly speeds: Speed[] } | undefined>;
}

function checkSpeed(speed: Speed, offered: readonly Speed[]): void {
  if (!offered.includes(speed)) {
    throw new SpeedRefused(speed, offered);
  }
}

export function speedConversations(
  store: Store,
  models: Models,
  contextOf: ContextOf,
  { enabled, ultrafast }: { readonly enabled: boolean; readonly ultrafast: boolean },
): SpeedConversations {
  const offeredFor = async (
    email: string,
    ref: ModelRef | undefined,
  ): Promise<readonly Speed[]> => {
    const speeds =
      enabled && ref !== undefined
        ? speedsOf(models.getModel(ref.provider, ref.modelId), ultrafast)
        : [];
    return speeds.length > 0 && (await isDeveloper(contextOf, email)) ? speeds : [];
  };
  const offeredIn = async (email: string, conversation: Conversation) =>
    offeredFor(email, enabled ? (await conversation.agent(context)).model : undefined);
  return {
    create: async (email, options = {}) => {
      const selected = selectedStore(store, models, options.model);
      if (options.speed !== undefined && options.speed !== "standard") {
        checkSpeed(options.speed, await offeredFor(email, selected.model));
      }
      if (options.thinking !== undefined) {
        checkThinkingLevel(models, selected.model, options.thinking);
      }
      return createConversation(selected, email, options);
    },
    speeds: async (email) => offeredFor(email, store.model),
    setSpeed: async (email, id, speed) => {
      const conversation = await findConversation(store, email, id);
      if (conversation === undefined) {
        throw new ConversationNotFound(id);
      }
      checkSpeed(speed, await offeredIn(email, conversation));
      await saveSpeed(conversation, email, speed);
    },
    setting: async (email, conversation) => {
      const speeds = await offeredIn(email, conversation);
      if (speeds.length === 0) {
        return undefined;
      }
      const info = await store.harness.snapshot(InfoDoc, conversation.id, context);
      return { speed: offeredSpeed(info, speeds), speeds: [...speeds] };
    },
  };
}

/**
 * Which provider sessions send their next request faster than Standard. Every request decides for
 * itself before it starts, and the provider call takes the decision, so a request that fails or is
 * aborted in between leaves nothing that a later request could inherit.
 */
export function requestSpeeds(): {
  readonly decide: (session: string, speed: Speed) => void;
  readonly take: (session: string | undefined) => Speed;
} {
  const faster = new Map<string, Speed>();
  return {
    decide: (session, speed) => {
      if (speed === "standard") {
        faster.delete(session);
      } else {
        faster.set(session, speed);
      }
    },
    take: (session) => {
      const speed = session === undefined ? undefined : faster.get(session);
      if (session !== undefined) {
        faster.delete(session);
      }
      return speed ?? "standard";
    },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type Payload = NonNullable<Parameters<Models["stream"]>[2]>["onPayload"];

/**
 * Asks for Ultrafast in the request itself: pi-ai's service tiers don't name it yet. Whatever the
 * caller's own hook made of the request is kept.
 */
function ultrafastPayload(inner: Payload): NonNullable<Payload> {
  return async (payload, model) => {
    const body = (await inner?.(payload, model)) ?? payload;
    return isRecord(body) ? { ...body, service_tier: "ultrafast" } : body;
  };
}

/** Pi Durable doesn't expose service tiers. Match each authorized request to its own provider ID. */
export function speedRequests(
  models: Models,
  contextOf: ContextOf,
  ultrafast: boolean,
): { models: Models; extension: Extension } {
  const speeds = requestSpeeds();
  return {
    models: {
      ...withClientIdentity(models, {}),
      streamSimple: (model, transcript, options) => {
        const speed = speeds.take(options?.sessionId);
        if (
          speed === "standard" ||
          !isCodex(model) ||
          !speedsOf(model, ultrafast).includes(speed)
        ) {
          return models.streamSimple(model, transcript, options);
        }
        // pi-ai's simple Codex stream drops serviceTier. Use the full stream with the same reasoning.
        const reasoning = clampThinkingLevel(model, options?.reasoning ?? "off");
        return models.stream(model, transcript, {
          ...options,
          ...(reasoning === "off" ? {} : { reasoningEffort: reasoning }),
          ...(speed === "fast"
            ? { serviceTier: "priority" }
            : { onPayload: ultrafastPayload(options?.onPayload) }),
        });
      },
    } satisfies Models,
    extension: defineExtension({
      name: "dipper.speed",
      hooks: [
        hook(GenerationTask, {
          beforeRequest: async (_request, api, at) => {
            const info = await api.snapshot(InfoDoc, api.conversationId, at);
            const saved = savedSpeed(info);
            const speed =
              saved !== "standard" &&
              info !== undefined &&
              (await isDeveloper(contextOf, info.owner))
                ? saved
                : "standard";
            // A conversation with no provider session yet has had no request to undo.
            const provider = await api.snapshot(ProviderDoc, api.conversationId, at);
            if (provider !== undefined) {
              speeds.decide(provider.sessionId, speed);
            }
          },
        }),
      ],
    }),
  };
}
