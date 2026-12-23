// Before a conversation's next turn, a model that can no longer answer gives way to the workspace's
// regular one (concept/models-and-usage.md#providers-and-keys): its provider was removed or lost its
// key, or nobody offers the model any more. So does one on a host's AI key with nothing left to
// spend this month, when the regular one can go on without it. Any other conversation keeps the model it has.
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
  /** Whether the model would run on a host's key that has nothing left to spend this month. */
  readonly usedUp: (model: ModelRef) => Promise<boolean>;
  /** Whether the run under way may go on using a host's key, since their limit let it start on it. */
  readonly letThrough: (id: ConversationId) => Promise<boolean>;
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

/** Which models can answer in a conversation, and which of them its next turn runs on. */
function choosing({ live, usedUp }: Pick<KeeperParts, "live" | "usedUp">) {
  /** The models that can answer in the conversation: its own, then the regular one. */
  const answering = async (conversation: Conversation): Promise<ModelRef[]> => {
    await live.refresh();
    if (live.now().off !== undefined) {
      return [];
    }
    const { model } = await conversation.agent(context);
    const ready: ModelRef[] = [];
    for (const each of [...(model === undefined ? [] : [model]), modelRef(live.now().model)]) {
      if (await live.ready(each)) {
        ready.push(each);
      }
    }
    return ready;
  };

  /** The first not used up. When every one is, the first, which the limits say to the person. */
  const firstWithMoney = async (ready: readonly ModelRef[]): Promise<ModelRef | undefined> => {
    for (const model of ready) {
      if (!(await usedUp(model))) {
        return model;
      }
    }
    return ready[0];
  };
  const next = async (conversation: Conversation): Promise<ModelRef | undefined> => {
    return firstWithMoney(await answering(conversation));
  };
  return { answering, next, firstWithMoney };
}

export function modelKeeper({
  live,
  models,
  harness,
  usedUp,
  letThrough,
  onRouting,
}: KeeperParts): ModelKeeper {
  const { answering, next, firstWithMoney } = choosing({ live, usedUp });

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

  const moveIfNeeded = async (
    conversation: Conversation,
    to: ModelRef | undefined,
  ): Promise<boolean> => {
    if (to !== undefined && !same((await conversation.agent(context)).model, to)) {
      await move(conversation, to);
    }
    return to !== undefined;
  };

  return {
    next,
    keep: async (conversation) => {
      if (!(await moveIfNeeded(conversation, await next(conversation)))) {
        throw new ModelNotReady(live.now().off);
      }
    },
    keepRunning: async (id) => {
      const conversation = await harness().conversation(id, context);
      if (conversation !== undefined) {
        const ready = await answering(conversation);
        // A run the host's limit let start on their key finishes, even past it. One that ran on
        // another key may not take the host's up once theirs is used up.
        const to = (await letThrough(id)) ? ready[0] : await firstWithMoney(ready);
        await moveIfNeeded(conversation, to);
      }
    },
  };
}
