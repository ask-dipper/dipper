// Whose turn a shared chat is on, and who waits (concept/chat.md#shared-chats). Pi Durable joins
// whatever is queued to the run going on, so only one person's messages are ever handed to it:
// everyone else's wait here until that run is over. Everything that starts a turn goes through
// take(), one at a time for each conversation, or one person's words could run with another's access.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { InboxDoc, LiveDoc, type Conversation } from "@earendil-works/pi-durable";
import { CommandError } from "@dipper/core";
import { newestFirst } from "../content/transcript.ts";
import { mayRead, mayWrite, ReadOnly } from "./access.ts";
import { onceIdle, type Sink } from "./after-run.ts";
import { infoFor, writableConversation, type Store } from "./conversations.ts";
import { InfoDoc, WaitingDoc, type WaitingMessage } from "./docs.ts";
import { withFloor } from "./floor-lock.ts";
import { leftMessage, wordsOf } from "./left-message.ts";
import { noteLine } from "./notice.ts";
import { senderIn, type TurnEntry } from "./sender.ts";

const context = BACKGROUND_CONTEXT;

/** How often Dipper tries to start a waiting message whose start failed, before it says so. */
const TRIES = 3;
/** How long it waits before it tries again, longer each time. */
const TRY_AGAIN_MS = 1000;
const LONGEST_MS = 60_000;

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
  /**
   * Takes back a waiting message of the person's, or does `otherwise` when none waits by that ID.
   * The floor is held for both, since a message can move between Pi's queue and the line.
   */
  readonly takeBack: <T>(
    conversation: Conversation,
    message: { readonly by: string; readonly id: string },
    otherwise: () => Promise<T>,
  ) => Promise<T | "withdrawn">;
  /** Starts what waits once the agent is idle, as after a restart. */
  readonly goOn: (conversation: Conversation) => void;
}

/** How often in a row starting each waiting message, or each chat's line, failed. */
type Failures = Map<string, number>;

interface FloorParts extends Sink {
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

interface Parts extends FloorParts {
  readonly failures: Failures;
  /** The chats whose line is being looked after. */
  readonly looking: Set<string>;
}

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
function unanswered(waiting: WaitingMessage, name: string, error: unknown): string {
  const words = wordsOf(waiting)?.text.replace(/\s+/g, " ").trim() ?? "";
  const quoted = words.length > QUOTED ? `${words.slice(0, QUOTED - 1).trimEnd()}…` : words;
  const why = error instanceof CommandError ? error.message : "Something went wrong.";
  return `Dipper couldn’t answer ${name}${quoted === "" ? "" : `, who wrote “${quoted}”`}. ${why}`;
}

const mayStart = async (
  { store }: Pick<Parts, "store">,
  { id }: Conversation,
  by: string,
): Promise<boolean> => mayWrite(store.workspace, await infoFor(store, String(id)), by);

/**
 * Puts what a failed run never read at the front of the line, or it would join the next turn,
 * whoever's that is. In one commit, so each message is always in just one of the two places: its
 * sender may be taking it back right now.
 */
async function putBack({ store }: Parts, conversation: Conversation, by: string): Promise<void> {
  const at = store.now().toISOString();
  await conversation.commit(async (tx) => {
    const inbox = await tx.doc(InboxDoc, conversation.id);
    const line = await tx.doc(WaitingDoc, conversation.id);
    const left = inbox.items.flatMap((item) => (item.mode === "write" ? [] : [item]));
    inbox.items = inbox.items.filter(({ mode }) => mode === "write");
    line.messages = [...left.map((item) => leftMessage(item, by, at)), ...line.messages];
    for (const { id } of left) {
      tx.settleSubmission(id, { status: "unanswered", reason: "aborted" });
    }
  }, context);
}

/** Counts a failure, and gives how many there were in a row. */
function failedAgain(failures: Failures, key: string): number {
  const times = (failures.get(key) ?? 0) + 1;
  failures.set(key, times);
  return times;
}

/** Starts the waiting message's turn, or gives why it never will. Throws to be tried again. */
async function beginOrRefuse(
  parts: Parts,
  conversation: Conversation,
  next: WaitingMessage,
): Promise<{ readonly refused?: unknown }> {
  if (!(await mayStart(parts, conversation, next.by))) {
    return { refused: new ReadOnly() };
  }
  try {
    await parts.begin(conversation, next);
    return {};
  } catch (error) {
    if (!(error instanceof CommandError)) {
      if (parts.closed() || failedAgain(parts.failures, next.id) < TRIES) {
        throw error;
      }
      parts.onError(error);
    }
    return { refused: error };
  }
}

/** Moves the line on by one step, if it can. False once nobody waits. */
async function startNext(parts: Parts, conversation: Conversation): Promise<boolean> {
  const { store } = parts;
  const [next] = await waitingIn(store, conversation);
  if (next === undefined) {
    return false;
  }
  const holder = await holderOf(store, conversation);
  if (holder?.running === false) {
    await putBack(parts, conversation, holder.by);
    return true;
  }
  if (holder !== undefined && holder.by !== next.by) {
    return true;
  }
  if (holder === undefined) {
    await parts.booked(String(conversation.id));
  }
  const { refused } = await beginOrRefuse(parts, conversation, next);
  const info = await infoFor(store, String(conversation.id));
  // Someone who lost the chat takes their words with them.
  if (refused !== undefined && (await mayRead(store.workspace, info, next.by))) {
    const name = (await store.workspace.nameOf(next.by)) ?? next.by;
    await noteLine(conversation, unanswered(next, name, refused));
  }
  await forget(conversation, next.id);
  parts.failures.delete(next.id);
  return true;
}

/**
 * Moves the line on once the agent is idle. One look at a time for each chat, which every other
 * call joins, or several would use up a message's tries at once.
 */
function goOn(parts: Parts, conversation: Conversation): void {
  const id = String(conversation.id);
  if (parts.looking.has(id)) {
    return;
  }
  parts.looking.add(id);
  look(parts, conversation);
}

function look(parts: Parts, conversation: Conversation): void {
  const { failures, looking, store } = parts;
  const id = String(conversation.id);
  onceIdle(conversation, parts, async () => {
    try {
      await withFloor(conversation, async () => {
        const more = store.ids.has(id) && (await startNext(parts, conversation));
        failures.delete(id);
        // With the floor still held, so a message that comes to wait next looks for itself.
        looking.delete(id);
        if (more) {
          goOn(parts, conversation);
        }
      });
    } catch (error) {
      if (!parts.closed()) {
        // Nothing else may come to move the line on.
        const delay = Math.min(TRY_AGAIN_MS * 2 ** (failedAgain(failures, id) - 1), LONGEST_MS);
        setTimeout(() => {
          if (!parts.closed()) {
            look(parts, conversation);
          }
        }, delay).unref();
      }
      throw error;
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
  // Not past anyone who waits, nor past an earlier message of the person's own.
  const behind = (await waitingIn(store, conversation)).some(
    (each) => holder?.by !== by || each.by === by,
  );
  if (behind) {
    return false;
  }
  if (holder === undefined) {
    await parts.booked(String(conversation.id));
  } else if (holder.by !== by) {
    if (!holder.running) {
      await putBack(parts, conversation, holder.by);
      goOn(parts, conversation);
    }
    return false;
  }
  await start();
  goOn(parts, conversation);
  return true;
}

export function floorOf(given: FloorParts): Floor {
  const parts: Parts = { ...given, failures: new Map(), looking: new Set() };
  return {
    // Access is checked with the floor held, since losing it takes the floor too (members.ts).
    take: async (conversation, by, start) =>
      withFloor(
        conversation,
        async () =>
          (await mayStart(parts, conversation, by)) && takeNow(parts, conversation, by, start),
      ),
    takeOrWait: async (conversation, waiting, start) =>
      withFloor(conversation, async () => {
        await writableConversation(parts.store, waiting.by, String(conversation.id));
        if (!(await takeNow(parts, conversation, waiting.by, start))) {
          await wait(conversation, waiting);
          goOn(parts, conversation);
        }
      }),
    takeBack: async (conversation, { by, id }, otherwise) =>
      withFloor(conversation, async () => {
        const found = (await waitingIn(parts.store, conversation)).some(
          (each) => each.id === id && each.by === by && wordsOf(each) !== undefined,
        );
        if (!found) {
          return otherwise();
        }
        await forget(conversation, id);
        return "withdrawn";
      }),
    goOn: (conversation) => {
      goOn(parts, conversation);
    },
  };
}
