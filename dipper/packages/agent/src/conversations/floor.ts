// Whose turn a shared chat is on, and who waits (concept/chat.md#shared-chats). Pi Durable joins
// whatever is queued to the run going on, so only one person's messages are ever handed to it:
// everyone else's wait here until that run is over. Everything that starts a turn goes through
// take(), one at a time for each conversation, or one person's words could run with another's access.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { InboxDoc, LiveDoc, type Conversation } from "@earendil-works/pi-durable";
import { CommandError, inTurn } from "@dipper/core";
import { newestFirst } from "../content/transcript.ts";
import { mayWrite } from "./access.ts";
import { onceIdle, type Sink } from "./after-run.ts";
import { infoFor, type Store } from "./conversations.ts";
import { InfoDoc, WaitingDoc, waitedMessage, type WaitingMessage } from "./docs.ts";
import { noteLine } from "./notice.ts";
import { senderIn, type TurnEntry } from "./sender.ts";

const context = BACKGROUND_CONTEXT;

/** How many messages one person may have waiting in a chat. */
const MOST_WAITING = 5;

export interface Floor {
  /**
   * Starts the person's turn, or adds to the one going on for them. False, with nothing started,
   * while the agent works for someone else or someone else waits.
   */
  readonly take: (
    conversation: Conversation,
    by: string,
    start: () => Promise<void>,
  ) => Promise<boolean>;
  /** As take, but what can't start yet waits its turn. */
  readonly takeOrWait: (
    conversation: Conversation,
    waiting: WaitingMessage,
    start: () => Promise<void>,
  ) => Promise<void>;
  /** Takes back a waiting message of the person's. False when none waits by that ID. */
  readonly takeBack: (conversation: Conversation, by: string, id: string) => Promise<boolean>;
  /** Starts what waits once the agent is idle, as after a restart. */
  readonly goOn: (conversation: Conversation) => void;
}

interface Parts extends Sink {
  readonly store: Store;
  /** Starts the turn of a message that waited. */
  readonly begin: (conversation: Conversation, waiting: WaitingMessage) => Promise<void>;
  /** Resolves once the use of the runs so far is booked, so the next person's isn't theirs. */
  readonly booked: (id: string) => Promise<void>;
}

/** Whom the conversation works for, or undefined while it is idle with nothing queued. */
export async function holderOf(
  { harness }: Pick<Store, "harness">,
  conversation: Conversation,
): Promise<{ readonly by: string; readonly running: boolean } | undefined> {
  const { id } = conversation;
  const owner = (await harness.snapshot(InfoDoc, id, context))?.owner ?? "";
  const running = (await harness.snapshot(LiveDoc, id, context))?.run !== undefined;
  // All that is queued is one person's, and a run that just began hasn't placed its message yet.
  // A run that failed leaves its queue behind.
  const queued = await queuedInputs({ harness }, conversation);
  if (queued.length > 0) {
    return { by: await senderIn(queuedEntries(queued), owner), running };
  }
  return running ? { by: await senderIn(newestFirst(conversation), owner), running } : undefined;
}

/** The queued items as the entries they will be placed as. */
function queuedEntries(queued: Awaited<ReturnType<typeof queuedInputs>>): TurnEntry[] {
  return queued.map(({ entry }) => ({ kind: entry?.kind ?? "pi.user", data: entry?.data ?? null }));
}

async function queuedInputs({ harness }: Pick<Store, "harness">, { id }: Conversation) {
  const inbox = await harness.snapshot(InboxDoc, id, context);
  return (inbox?.items ?? []).flatMap((item) => (item.mode === "write" ? [] : [item]));
}

export async function waitingIn(
  { harness }: Pick<Store, "harness">,
  { id }: Pick<Conversation, "id">,
): Promise<readonly WaitingMessage[]> {
  return (await harness.snapshot(WaitingDoc, id, context))?.messages ?? [];
}

const keyOf = ({ id }: Conversation): string => `chat:${String(id)}`;

async function forget(conversation: Conversation, id: string): Promise<void> {
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(WaitingDoc, conversation.id);
    doc.messages = doc.messages.filter((each) => each.id !== id);
  }, context);
}

async function wait(conversation: Conversation, waiting: WaitingMessage): Promise<void> {
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(WaitingDoc, conversation.id);
    if (doc.messages.some(({ id }) => id === waiting.id)) {
      return;
    }
    const own = doc.messages.filter(
      ({ by, message }) => by === waiting.by && message !== undefined,
    );
    if (waiting.message !== undefined && own.length >= MOST_WAITING) {
      throw new CommandError(
        "conflict",
        `You already have ${String(MOST_WAITING)} messages waiting in this chat.`,
      );
    }
    doc.messages.push(waiting);
  }, context);
}

const QUOTED = 120;

/** What everyone reads of a message that waited and then couldn't start, such as at a limit. */
function unanswered(waiting: WaitingMessage, name: string, error: CommandError): string {
  const words = waitedMessage(waiting)?.text.replace(/\s+/g, " ").trim() ?? "";
  const quoted = words.length > QUOTED ? `${words.slice(0, QUOTED - 1).trimEnd()}…` : words;
  return `Dipper couldn’t answer ${name}${quoted === "" ? "" : `, who wrote “${quoted}”`}. ${error.message}`;
}

/** Whether the person's turn can start now, clearing what a failed run left of someone else's. */
async function free(
  { store, booked }: Parts,
  conversation: Conversation,
  by: string,
): Promise<boolean> {
  const holder = await holderOf(store, conversation);
  if (holder?.by === by) {
    return true;
  }
  if (holder?.running === true) {
    return false;
  }
  for (const { id } of await queuedInputs(store, conversation)) {
    await store.harness.abortSubmission(id, context, conversation.id);
  }
  await booked(String(conversation.id));
  return true;
}

/** Starts the first message in line, if it can. False when nothing changed. */
async function startNext(parts: Parts, conversation: Conversation): Promise<boolean> {
  const { store, begin } = parts;
  const [next] = await waitingIn(store, conversation);
  if (next === undefined || !(await free(parts, conversation, next.by))) {
    return false;
  }
  if (await mayWrite(store.workspace, await infoFor(store, String(conversation.id)), next.by)) {
    try {
      await begin(conversation, next);
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      const name = (await store.workspace.nameOf(next.by)) ?? next.by;
      await noteLine(conversation, unanswered(next, name, error));
    }
  }
  await forget(conversation, next.id);
  return true;
}

function goOn(parts: Parts, conversation: Conversation): void {
  const { ids } = parts.store;
  onceIdle(conversation, parts, async () => {
    const went = await inTurn(keyOf(conversation), undefined, async () =>
      ids.has(String(conversation.id)) ? startNext(parts, conversation) : false,
    );
    if (went) {
      goOn(parts, conversation);
    }
  });
}

/** Starts the person's turn if it is theirs to start. Called with the conversation's floor held. */
async function takeNow(
  parts: Parts,
  conversation: Conversation,
  by: string,
  start: () => Promise<void>,
): Promise<boolean> {
  const { store } = parts;
  const info = await infoFor(store, String(conversation.id));
  if (info?.shared !== true) {
    await start();
    return true;
  }
  const holder = await holderOf(store, conversation);
  const behind = holder?.by !== by && (await waitingIn(store, conversation)).length > 0;
  if (behind || !(await free(parts, conversation, by))) {
    return false;
  }
  await start();
  goOn(parts, conversation);
  return true;
}

export function floorOf(parts: Parts): Floor {
  const holding = async <T>(conversation: Conversation, work: () => Promise<T>): Promise<T> =>
    inTurn(keyOf(conversation), undefined, work);
  return {
    take: async (conversation, by, start) =>
      holding(conversation, async () => takeNow(parts, conversation, by, start)),
    takeOrWait: async (conversation, waiting, start) =>
      holding(conversation, async () => {
        if (!(await takeNow(parts, conversation, waiting.by, start))) {
          await wait(conversation, waiting);
          goOn(parts, conversation);
        }
      }),
    takeBack: async (conversation, by, id) =>
      holding(conversation, async () => {
        const found = (await waitingIn(parts.store, conversation)).some(
          (each) => each.id === id && each.by === by && each.message !== undefined,
        );
        if (found) {
          await forget(conversation, id);
        }
        return found;
      }),
    goOn: (conversation) => {
      goOn(parts, conversation);
    },
  };
}
