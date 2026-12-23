// Before a conversation's next turn, a model that can no longer answer gives way to the workspace's
// regular one (concept/models-and-usage.md#providers-and-keys): its provider was removed or lost its
// key, or nobody offers the model any more. Any other conversation keeps the model it has.
import { DEFAULT_THINKING_LEVEL, type ThinkingLevel } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import type { Conversation, ConversationId, Harness, ModelRef } from "@earendil-works/pi-durable";
import { InfoDoc, type RoutingRecord } from "../conversations/docs.ts";
import { defaultThinkingOf } from "../conversations/thinking.ts";
import { ModelNotReady } from "../errors.ts";
import type { LiveSettings } from "./live-settings.ts";
import { modelRef } from "./model-ref.ts";

const context = BACKGROUND_CONTEXT;

interface KeeperParts {
  readonly live: LiveSettings;
  readonly models: Models;
  readonly harness: () => Harness;
  /** Told of a routing record a move changed. */
  readonly onRouting: (conversation: string, record: RoutingRecord) => void;
}

export interface ModelKeeper {
  /**
   * The model the conversation's next turn runs on, with the settings read again. Undefined while
   * chat is off, whatever keys there still are, and when neither its own nor the regular one can
   * answer.
   */
  readonly next: (conversation: Conversation) => Promise<ModelRef | undefined>;
  /** Moves the conversation if it has to. Throws ModelNotReady when no model can answer. */
  readonly keep: (conversation: Conversation) => Promise<void>;
  /** The same between a run's requests, where nothing to move to leaves the run to go on. */
  readonly keepRunning: (id: ConversationId) => Promise<void>;
}

const same = (a: ModelRef | undefined, b: ModelRef): boolean =>
  a?.provider === b.provider && a.modelId === b.modelId;

export function modelKeeper({ live, models, harness, onRouting }: KeeperParts): ModelKeeper {
  const next = async (conversation: Conversation): Promise<ModelRef | undefined> => {
    await live.refresh();
    if (live.now().available === false) {
      return undefined;
    }
    const { model } = await conversation.agent(context);
    if (model !== undefined && (await live.ready(model))) {
      return model;
    }
    const regular = modelRef(live.now().model);
    return (await live.ready(regular)) ? regular : undefined;
  };

  const move = async (conversation: Conversation, to: ModelRef): Promise<void> => {
    const { thinkingLevel } = await conversation.agent(context);
    const info = await harness().snapshot(InfoDoc, conversation.id, context);
    const wanted: ThinkingLevel =
      info?.thinkingPinned === false
        ? (live.now().thinking ?? DEFAULT_THINKING_LEVEL)
        : thinkingLevel;
    await conversation.configure(
      { model: to, thinkingLevel: defaultThinkingOf(models, to, wanted) },
      context,
    );
    if (info?.routing === undefined) {
      return;
    }
    // Cost and thinking follow the model it runs on now, not the one it was routed to.
    const name = `${to.provider}/${to.modelId}`;
    const routing: RoutingRecord = { ...info.routing, tier: "primary", model: name };
    await conversation.commit(async (tx) => {
      (await tx.doc(InfoDoc, conversation.id)).routing = routing;
    }, context);
    onRouting(String(conversation.id), routing);
  };

  const moveIfNeeded = async (conversation: Conversation): Promise<boolean> => {
    const to = await next(conversation);
    if (to !== undefined && !same((await conversation.agent(context)).model, to)) {
      await move(conversation, to);
    }
    return to !== undefined;
  };

  return {
    next,
    keep: async (conversation) => {
      if (!(await moveIfNeeded(conversation))) {
        throw new ModelNotReady();
      }
    },
    keepRunning: async (id) => {
      const conversation = await harness().conversation(id, context);
      if (conversation !== undefined) {
        await moveIfNeeded(conversation);
      }
    },
  };
}
