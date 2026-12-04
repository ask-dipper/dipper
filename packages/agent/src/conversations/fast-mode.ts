import { CommandError, type Context } from "@dipper/core";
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
import { checkThinkingLevel } from "./thinking.ts";
import type { ConversationSummary } from "../browser.ts";
import type { CreateConversationOptions } from "../types.ts";

const context = BACKGROUND_CONTEXT;

export class FastModeRefused extends Error {
  constructor() {
    super("Only Developers can turn on Fast mode, and only for local Codex chats.");
    this.name = "FastModeRefused";
  }
}

function isCodex(model: Model<string> | undefined): model is Model<"openai-codex-responses"> {
  return model?.provider === "openai-codex" && hasApi(model, "openai-codex-responses");
}

async function setFastMode(
  conversation: Conversation,
  email: string,
  fast: boolean,
): Promise<void> {
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    if (info.owner !== personKey(email)) {
      throw new ConversationNotFound(String(conversation.id));
    }
    info.fast = fast;
    if (fast) {
      await openProviderSession(tx, conversation.id);
    }
  }, context);
}

type ContextOf = (email: string) => Promise<Context>;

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

export interface FastConversations {
  readonly create: (
    email: string,
    options?: CreateConversationOptions,
  ) => Promise<ConversationSummary>;
  readonly canUseFast: (email: string) => Promise<boolean>;
  readonly setFast: (email: string, id: string, fast: boolean) => Promise<void>;
  readonly setting: (email: string, conversation: Conversation) => Promise<boolean | undefined>;
}

export function fastConversations(
  store: Store,
  models: Models,
  contextOf: ContextOf,
  enabled: boolean,
): FastConversations {
  const canUse = async (email: string, ref: ModelRef | undefined) =>
    enabled &&
    ref !== undefined &&
    isCodex(models.getModel(ref.provider, ref.modelId)) &&
    (await isDeveloper(contextOf, email));
  const allowed = async (email: string, conversation: Conversation) =>
    enabled && (await canUse(email, (await conversation.agent(context)).model));
  return {
    create: async (email, options = {}) => {
      if (options.fast === true && !(await canUse(email, store.model))) {
        throw new FastModeRefused();
      }
      if (options.thinking !== undefined) {
        checkThinkingLevel(models, store.model, options.thinking);
      }
      return createConversation(store, email, options);
    },
    canUseFast: async (email) => canUse(email, store.model),
    setFast: async (email, id, fast) => {
      const conversation = await findConversation(store, email, id);
      if (conversation === undefined) {
        throw new ConversationNotFound(id);
      }
      if (!(await allowed(email, conversation))) {
        throw new FastModeRefused();
      }
      await setFastMode(conversation, email, fast);
    },
    setting: async (email, conversation) => {
      if (!(await allowed(email, conversation))) {
        return undefined;
      }
      return (await store.harness.snapshot(InfoDoc, conversation.id, context))?.fast ?? false;
    },
  };
}

/**
 * Which provider sessions send their next request at priority tier. Every request decides for
 * itself before it starts, and the provider call takes the decision, so a request that fails or is
 * aborted in between leaves nothing that a later request could inherit.
 */
export function priorityTier(): {
  readonly decide: (session: string, priority: boolean) => void;
  readonly take: (session: string | undefined) => boolean;
} {
  const priority = new Set<string>();
  return {
    decide: (session, fast) => {
      if (fast) {
        priority.add(session);
      } else {
        priority.delete(session);
      }
    },
    take: (session) => session !== undefined && priority.delete(session),
  };
}

/** Pi Durable doesn't expose service tiers. Match each authorized request to its own provider ID. */
export function fastRequests(
  models: Models,
  contextOf: ContextOf,
): { models: Models; extension: Extension } {
  const tier = priorityTier();
  return {
    models: {
      ...withClientIdentity(models, {}),
      streamSimple: (model, transcript, options) => {
        if (!tier.take(options?.sessionId) || !isCodex(model)) {
          return models.streamSimple(model, transcript, options);
        }
        // pi-ai's simple Codex stream drops serviceTier. Use the full stream with the same reasoning.
        const reasoning = clampThinkingLevel(model, options?.reasoning ?? "off");
        return models.stream(model, transcript, {
          ...options,
          ...(reasoning === "off" ? {} : { reasoningEffort: reasoning }),
          serviceTier: "priority",
        });
      },
    } satisfies Models,
    extension: defineExtension({
      name: "dipper.fast",
      hooks: [
        hook(GenerationTask, {
          beforeRequest: async (_request, api, at) => {
            const info = await api.snapshot(InfoDoc, api.conversationId, at);
            const fast = info?.fast === true && (await isDeveloper(contextOf, info.owner));
            // A conversation with no provider session yet has had no request to undo.
            const provider = await api.snapshot(ProviderDoc, api.conversationId, at);
            if (provider !== undefined) {
              tier.decide(provider.sessionId, fast);
            }
          },
        }),
      ],
    }),
  };
}
