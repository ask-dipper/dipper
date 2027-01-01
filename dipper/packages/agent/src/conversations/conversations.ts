// A person's conversations: making, listing, finding, and deleting them. A conversation is its
// owner's alone (concept/chat.md#conversations), so every call names the person, and someone else's
// answers as if it didn't exist.
import { personKey, withoutTags, type NewConversation, type ThinkingLevel } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type {
  Conversation,
  ConversationId,
  Cursor,
  Harness,
  ModelRef,
  Tx,
} from "@earendil-works/pi-durable";
import {
  type ConversationInfo,
  ClockDoc,
  InfoDoc,
  OwnerIndexDoc,
  PageDoc,
  without,
} from "./docs.ts";
import { withTurnLock } from "./turn-lock.ts";
import { initializeQuestions, retireQuestions } from "./questions-state.ts";
import type { ApprovalMode, ConversationDetail, ConversationSummary } from "../browser.ts";
import { followedFor, followedIn, forgetFollowed, heardFrom } from "./followed-runs.ts";
import { clearMark, markUnrecorded, unrecorded } from "./usage-marks.ts";
import { ConversationNotFound } from "../errors.ts";

const context = BACKGROUND_CONTEXT;

/** What the conversation calls need: the Harness, its conversations' IDs, and the time. */
export interface Store {
  readonly harness: Harness;
  /** Conversation IDs by their text, as people's links and the web API carry them. */
  readonly ids: Map<string, ConversationId>;
  readonly model: ModelRef;
  readonly thinking: ThinkingLevel;
  /** The approval mode a new conversation starts in. Left out, none is saved with it. */
  readonly approval?: ApprovalMode | undefined;
  readonly now: () => Date;
}

/**
 * The ID of every conversation in storage that hasn't been deleted, read once when the agent
 * opens. Pi Durable keeps a deleted conversation's record, but its InfoDoc is retired.
 */
export async function knownIds(harness: Harness): Promise<Map<string, ConversationId>> {
  const ids = new Map<string, ConversationId>();
  let cursor: Cursor | undefined;
  do {
    const page = await harness.commit(async (tx) => tx.scanConversations({}, 500, cursor), context);
    for (const record of page.items) {
      const info = await harness.snapshot(InfoDoc, record.id, context);
      if (info !== undefined && info.owner !== "") {
        ids.set(String(record.id), record.id);
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return ids;
}

/** A conversation whose last run may not be recorded, with its owner and its last message's time. */
export interface Kept {
  readonly conversation: Conversation;
  readonly owner: string;
  readonly updatedAt: string;
}

/** The conversations still in storage whose last run may not be in the usage ledger. */
export async function unrecordedConversations(store: Store): Promise<Kept[]> {
  const kept: Kept[] = [];
  for (const { id, owner, at } of await unrecorded(store.harness)) {
    const conversationId = store.ids.get(id);
    const conversation =
      conversationId === undefined
        ? undefined
        : await store.harness.conversation(conversationId, context);
    if (conversation !== undefined) {
      kept.push({ conversation, owner, updatedAt: at });
    }
  }
  return kept;
}

/** Makes a conversation for the person. */
export async function createConversation(
  store: Store,
  email: string,
  options: NewConversation = {},
): Promise<ConversationSummary> {
  const title = options.title ?? "";
  const thinkingLevel = store.thinking;
  const approval = options.approval ?? store.approval;
  const owner = personKey(email);
  const at = store.now().toISOString();
  const conversation = await store.harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: { model: store.model, thinkingLevel },
      init: async (tx, id) => {
        const info = await tx.doc(InfoDoc, id);
        Object.assign(info, {
          owner,
          title,
          createdAt: at,
          updatedAt: at,
        });
        // Saved now, before the first turn, so a later change of settings can't change it.
        if (approval !== undefined) {
          info.approval = approval;
        }
        await indexConversation(tx, id, info);
        // Made now, so a watch of the questions has a document to attach to.
        await initializeQuestions(tx, id);
      },
    },
    context,
  );
  const id = String(conversation.id);
  store.ids.set(id, conversation.id);
  return { id, title, createdAt: at, updatedAt: at, unread: false };
}

/** Marks a conversation Dipper follows a run for (concept/chat.md#a-followed-run). */
const waitingMark = (waiting: boolean): Pick<ConversationSummary, "waiting"> =>
  waiting ? { waiting: true } : {};

/** The person's conversations, most recently active first. */
export async function listConversations(
  store: Store,
  email: string,
): Promise<ConversationSummary[]> {
  const index = await store.harness.snapshot(OwnerIndexDoc, personKey(email), context);
  const listed = new Map(Object.entries(index?.conversations ?? {}));
  const waiting = new Set((await followedIn(store.harness)).map(({ id }) => id));
  return [...listed]
    .map(([id, { unread = false, ...summary }]) => ({
      id,
      ...summary,
      unread,
      ...waitingMark(waiting.has(id)),
    }))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
}

/** The conversation, whoever owns it, for Dipper's own work. */
export async function anyConversation(store: Store, id: string): Promise<Conversation | undefined> {
  const known = store.ids.get(id);
  return known === undefined ? undefined : store.harness.conversation(known, context);
}

/** What Dipper keeps of a conversation, or undefined for one it doesn't have. */
async function infoFor(
  store: Pick<Store, "harness" | "ids">,
  id: string,
): Promise<Readonly<ConversationInfo> | undefined> {
  const known = store.ids.get(id);
  return known === undefined ? undefined : store.harness.snapshot(InfoDoc, known, context);
}

/** Whether the conversation is this person's. One that was deleted is nobody's. */
const ownedBy = (info: Pick<ConversationInfo, "owner"> | undefined, email: string): boolean =>
  info !== undefined && info.owner !== "" && info.owner === personKey(email);

/** The conversation with this ID, or undefined when there is none or it isn't the person's. */
export async function findConversation(
  store: Store,
  email: string,
  id: string,
): Promise<Conversation | undefined> {
  return ownedBy(await infoFor(store, id), email) ? anyConversation(store, id) : undefined;
}

/** The person's conversation, or ConversationNotFound. */
export async function ownConversation(
  store: Store,
  email: string,
  id: string,
): Promise<Conversation> {
  const conversation = await findConversation(store, email, id);
  if (conversation === undefined) {
    throw new ConversationNotFound(id);
  }
  return conversation;
}

/**
 * Starts a turn in the person's conversation while nothing else can start one there or delete it.
 * False, with nothing started, when it isn't theirs any more, as once it is deleted.
 */
export async function startTurnIn(
  store: Store,
  email: string,
  conversation: Conversation,
  start: () => Promise<void>,
): Promise<boolean> {
  return withTurnLock(conversation, async () => {
    if (!ownedBy(await infoFor(store, String(conversation.id)), email)) {
      return false;
    }
    await start();
    return true;
  });
}

/** Changes what is kept of a conversation, checking in the commit that it is the person's. */
export async function changeOwn(
  conversation: Conversation,
  email: string,
  change: (info: ConversationInfo, tx: Tx) => void | Promise<void>,
): Promise<void> {
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    if (!ownedBy(info, email)) {
      throw new ConversationNotFound(String(conversation.id));
    }
    await change(info, tx);
  }, context);
}

/** Read the waiting mark and the runs it describes together, even if a run ends mid-request. */
export async function summaryWithRuns(
  store: Store,
  conversation: Conversation,
): Promise<(ConversationSummary & Pick<ConversationDetail, "following">) | undefined> {
  const info = await store.harness.snapshot(InfoDoc, conversation.id, context);
  if (info === undefined) {
    return undefined;
  }
  const { title, createdAt, updatedAt, unread = false } = info;
  const id = String(conversation.id);
  const following = await followedFor(store.harness, id);
  const summary = { id, title, createdAt, updatedAt, unread };
  return following.length === 0
    ? summary
    : { ...summary, waiting: true, following: [...following] };
}

/** Keeps the owner's listing in the same commit as the conversation itself. */
async function indexConversation(
  tx: Tx,
  id: ConversationId,
  { owner, title, createdAt, updatedAt, unread }: ConversationInfo,
): Promise<void> {
  const { conversations } = await tx.doc(OwnerIndexDoc, owner, null);
  const preview = unread === true ? conversations[String(id)]?.preview : undefined;
  conversations[String(id)] = {
    title,
    createdAt,
    updatedAt,
    ...(unread === undefined ? {} : { unread }),
    ...(preview === undefined ? {} : { preview }),
  };
}

/** Takes the conversation out of the person's list. */
export async function unlist(tx: Tx, id: ConversationId, person: string): Promise<void> {
  const index = await tx.doc(OwnerIndexDoc, person, null);
  index.conversations = without(index.conversations, String(id));
}

type Turn = { readonly id: ConversationId; readonly person: string } & (
  { readonly message: string; readonly now: Store["now"] } | { readonly scheduledAt: Date }
);

/**
 * A message or scheduled turn advances the conversation, the model clock and the usage mark
 * together. Recheck here that it is the person's, so deleting it while the turn is on its way rolls
 * back the commit.
 */
export async function touch(tx: Tx, turn: Turn): Promise<void> {
  const { id, person } = turn;
  const info = await tx.doc(InfoDoc, id);
  if (!ownedBy(info, person)) {
    throw new ConversationNotFound(String(id));
  }
  const byPerson = "message" in turn;
  info.updatedAt = (byPerson ? turn.now() : turn.scheduledAt).toISOString();
  (await tx.doc(ClockDoc, id)).at = info.updatedAt;
  await markUnrecorded(tx, { id: String(id), owner: person, at: info.updatedAt });
  if (byPerson) {
    // Only the person's own reply means they have read what came before.
    info.unread = false;
    if (info.title === "") {
      info.title = titleFrom(turn.message);
    }
    await heardFrom(tx, String(id));
  }
  await indexConversation(tx, id, info);
}

/** Marks a finished reply as unread. A conversation deleted meanwhile stays gone. */
export async function markUnread(store: Store, id: ConversationId, reply?: string): Promise<void> {
  if (store.ids.has(String(id))) {
    await store.harness.commit(async (tx) => markUnreadIn(tx, id, reply), context);
  }
}

/** Update the conversation and its listing in the same commit as a routine outcome. */
export async function markUnreadIn(tx: Tx, id: ConversationId, reply?: string): Promise<void> {
  const info = await tx.doc(InfoDoc, id);
  if (info.owner !== "") {
    const words = reply === undefined ? "" : withoutTags(reply).replace(/\s+/g, " ").trim();
    await mark(tx, { id, info }, true, words);
  }
}

/** Clears the mark, once the owner opens the conversation. */
export async function markRead(store: Store, id: ConversationId): Promise<void> {
  if (store.ids.has(String(id))) {
    await store.harness.commit(async (tx) => {
      const info = await tx.doc(InfoDoc, id);
      await mark(tx, { id, info }, false, "");
    }, context);
  }
}

async function mark(
  tx: Tx,
  { id, info }: { readonly id: ConversationId; readonly info: ConversationInfo },
  unread: boolean,
  words: string,
): Promise<void> {
  const index = await tx.doc(OwnerIndexDoc, info.owner, null);
  const listed = index.conversations[String(id)];
  if (listed === undefined) {
    return;
  }
  info.unread = unread;
  listed.unread = unread;
  if (words === "") {
    delete listed.preview;
  } else {
    listed.preview = words.length > 160 ? `${words.slice(0, 159).trimEnd()}…` : words;
  }
}

/** A title from a first message: its first line, tags as their words, up to 60 characters. */
function titleFrom(text: string): string {
  const line = withoutTags(text.trim().split("\n", 1)[0] ?? "");
  return line.length <= 60 ? line : `${line.slice(0, 59).trimEnd()}…`;
}

/**
 * Deletes a conversation, as far as Pi Durable allows (#75). Its run stops, and it leaves its
 * owner's list and every lookup, and Dipper's own documents about it are retired, which in SQLite
 * storage deletes their contents. Pi Durable keeps transcript entries for good: its storage has no
 * way to remove a conversation or an entry, so the messages stay in the file. False when another
 * call deleted it first.
 */
export async function retireConversation(
  store: Pick<Store, "harness" | "ids">,
  conversation: Conversation,
): Promise<boolean> {
  const id = String(conversation.id);
  return withTurnLock(conversation, async () => {
    if (!store.ids.has(id)) {
      return false;
    }
    await conversation.abort(context);
    await store.harness.commit(async (tx) => {
      await unlist(tx, conversation.id, (await tx.doc(InfoDoc, conversation.id)).owner);
      await clearMark(tx, { id });
      await forgetFollowed(tx, id);
      await tx.retireDoc(InfoDoc, conversation.id);
      await tx.retireDoc(PageDoc, conversation.id);
      await tx.retireDoc(ClockDoc, conversation.id);
      await retireQuestions(tx, conversation.id);
    }, context);
    store.ids.delete(id);
    return true;
  });
}

/** Deletes the person's conversation. False when they have none with this ID. */
export async function deleteConversation(
  store: Store,
  email: string,
  id: string,
): Promise<boolean> {
  const conversation = await findConversation(store, email, id);
  return conversation !== undefined && retireConversation(store, conversation);
}

/**
 * Deletes every conversation of someone who left the workspace, so whoever gets their address next
 * has none of them. One that fails doesn't hold up the rest.
 */
export async function deleteAllOf(store: Store, email: string): Promise<void> {
  const index = await store.harness.snapshot(OwnerIndexDoc, personKey(email), context);
  const failures: unknown[] = [];
  for (const id of Object.keys(index?.conversations ?? {})) {
    try {
      await deleteConversation(store, email, id);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "Could not delete all of someone's conversations.");
  }
}
