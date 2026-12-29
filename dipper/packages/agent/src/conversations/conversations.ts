// A person's conversations: making, listing, finding, and deleting them. A conversation is its
// owner's and the people's they invited (concept/chat.md#conversations), so every call names the
// person, and one they aren't in answers as if it didn't exist.
import {
  isRoutineKey,
  personKey,
  withoutTags,
  type BeforeAccess,
  type NewConversation,
  type ThinkingLevel,
} from "@dipper/core";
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
  WaitingDoc,
  without,
} from "./docs.ts";
import { withFloor } from "./floor-lock.ts";
import { initializeQuestions, retireQuestions } from "./questions-state.ts";
import type { ApprovalMode, ConversationDetail, ConversationSummary } from "../browser.ts";
import { followedFor, followedIn, forgetFollowed, heardFrom } from "./followed-runs.ts";
import { clearMark, markUnrecorded, unrecorded } from "./usage-marks.ts";
import { ConversationNotFound } from "../errors.ts";
import {
  isMember,
  mayRead,
  mayWrite,
  OwnerOnly,
  peopleIn,
  ReadOnly,
  runsChat,
  type Workspace,
} from "./access.ts";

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
  readonly workspace: Workspace;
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
  options: NewConversation & { readonly investigation?: true } = {},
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
        // Whoever looks after a routine writes there as themselves, so each turn says whose it is.
        if (isRoutineKey(owner)) {
          info.shared = true;
        }
        // Saved now, before the first turn, so a later change of settings can't change it.
        if (options.investigation) {
          info.investigation = true;
        }
        if (approval !== undefined) {
          info.approval = approval;
        }
        await indexConversation(tx, id, info);
        // Made now, so a watch of the questions has a document to attach to.
        await initializeQuestions(tx, id);
        await tx.doc(WaitingDoc, id);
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

/** The conversations in the person's own list, and in those of the routines they look after. */
async function listedFor({ harness, workspace }: Store, person: string) {
  const lists = await Promise.all(
    [person, ...(await workspace.managed(person))].map(async (key) =>
      harness.snapshot(OwnerIndexDoc, key, context),
    ),
  );
  // A routine's comes last, so a chat they were invited to before they looked after it is there once.
  return new Map(lists.flatMap((index) => Object.entries(index?.conversations ?? {})));
}

/** The person's conversations, most recently active first. */
export async function listConversations(
  store: Store,
  email: string,
): Promise<ConversationSummary[]> {
  const listed = await listedFor(store, personKey(email));
  const waiting = new Set((await followedIn(store.harness)).map(({ id }) => id));
  const sharing = await store.workspace.sharing();
  return [...listed]
    .filter(([, { owner }]) => owner === undefined || sharing)
    .map(([id, { unread = false, ...summary }]) => ({
      id,
      ...summary,
      unread,
      ...waitingMark(waiting.has(id)),
    }))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
}

/** The conversation, whoever is in it, for Dipper's own work. */
export async function anyConversation(store: Store, id: string): Promise<Conversation | undefined> {
  const known = store.ids.get(id);
  return known === undefined ? undefined : store.harness.conversation(known, context);
}

/** What Dipper keeps of a conversation, or undefined for one it doesn't have. */
export async function infoFor(
  store: Pick<Store, "harness" | "ids">,
  id: string,
): Promise<Readonly<ConversationInfo> | undefined> {
  const known = store.ids.get(id);
  return known === undefined ? undefined : store.harness.snapshot(InfoDoc, known, context);
}

/** The conversation with this ID, or undefined when there is none or the person isn't in it. */
export async function findConversation(
  store: Store,
  email: string,
  id: string,
): Promise<Conversation | undefined> {
  const info = await infoFor(store, id);
  return (await mayRead(store.workspace, info, email)) ? anyConversation(store, id) : undefined;
}

/** A conversation the person is in, or ConversationNotFound. */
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

/** A conversation the person may write in. */
export async function writableConversation(
  store: Store,
  email: string,
  id: string,
): Promise<Conversation> {
  const conversation = await ownConversation(store, email, id);
  if (!(await mayWrite(store.workspace, await infoFor(store, id), email))) {
    throw new ReadOnly();
  }
  return conversation;
}

/** Changes what is kept of a conversation, checking in the commit that it is the person's to run. */
export async function changeOwn(
  { workspace }: Pick<Store, "workspace">,
  conversation: Conversation,
  email: string,
  change: (info: ConversationInfo, tx: Tx) => void | Promise<void>,
): Promise<void> {
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    if (!(await runsChat(workspace, info, email))) {
      throw isMember(info, personKey(email))
        ? new OwnerOnly("do this")
        : new ConversationNotFound(String(conversation.id));
    }
    await change(info, tx);
  }, context);
}

const sharedMark = ({ owner, members = {} }: ConversationInfo, person: string) =>
  owner === person
    ? { ...(Object.keys(members).length === 0 ? {} : { shared: true as const }) }
    : { owner };

const unreadBy = (info: ConversationInfo, person: string): boolean | undefined =>
  info.owner === person ? info.unread : info.members?.[person]?.unread;

/** Whose marks and list hold the chat for this person: the routine's, for one they look after. */
const standsFor = async (
  { workspace }: Pick<Store, "workspace">,
  info: ConversationInfo,
  email: string,
): Promise<string> => ((await runsChat(workspace, info, email)) ? info.owner : personKey(email));

/** Read the waiting mark and the runs it describes together, even if a run ends mid-request. */
export async function summaryWithRuns(
  store: Store,
  conversation: Conversation,
  email: string,
): Promise<(ConversationSummary & Pick<ConversationDetail, "following">) | undefined> {
  const info = await store.harness.snapshot(InfoDoc, conversation.id, context);
  if (info === undefined) {
    return undefined;
  }
  const { title, createdAt, updatedAt } = info;
  const person = await standsFor(store, info, email);
  const unread = unreadBy(info, person) ?? false;
  const id = String(conversation.id);
  const following = await followedFor(store.harness, id);
  const summary = { id, title, createdAt, updatedAt, unread, ...sharedMark(info, person) };
  return following.length === 0
    ? summary
    : { ...summary, waiting: true, following: [...following] };
}

/**
 * Keeps everyone's listing in the same commit as the conversation itself. A reply someone hasn't
 * read keeps its preview, whoever wrote since.
 */
export async function indexConversation(
  tx: Tx,
  id: ConversationId,
  info: ConversationInfo,
): Promise<void> {
  const { title, createdAt, updatedAt } = info;
  for (const person of peopleIn(info)) {
    const { conversations } = await tx.doc(OwnerIndexDoc, person, null);
    const unread = unreadBy(info, person);
    const preview = unread === true ? conversations[String(id)]?.preview : undefined;
    conversations[String(id)] = {
      title,
      createdAt,
      updatedAt,
      ...(unread === undefined ? {} : { unread }),
      ...(preview === undefined ? {} : { preview }),
      ...sharedMark(info, person),
    };
  }
}

/** Takes the conversation out of the person's list. */
export async function unlist(tx: Tx, id: ConversationId, person: string): Promise<void> {
  const index = await tx.doc(OwnerIndexDoc, person, null);
  index.conversations = without(index.conversations, String(id));
}

/** Sets one person's unread mark. */
function setUnread(info: ConversationInfo, person: string, unread: boolean): void {
  const member = info.members?.[person];
  if (info.owner === person) {
    info.unread = unread;
  } else if (member !== undefined) {
    member.unread = unread;
  }
}

type Turn = { readonly id: ConversationId; readonly person: string } & (
  { readonly message: string; readonly now: Store["now"] } | { readonly scheduledAt: Date }
);

/**
 * A message or scheduled turn advances the conversation, the model clock and the usage mark
 * together. Recheck that the person is still in it here, so losing it while the turn is on its way
 * rolls back the commit.
 */
export async function touch(tx: Tx, turn: Turn): Promise<void> {
  const { id, person } = turn;
  const info = await tx.doc(InfoDoc, id);
  // Who looks after a routine is in no list of its chat. They were checked as the turn began.
  const inIt =
    (info.owner === person && info.ownerLeft !== true) ||
    isMember(info, person) ||
    isRoutineKey(info.owner);
  if (info.owner === "" || !inIt) {
    throw new ConversationNotFound(String(id));
  }
  const byPerson = "message" in turn;
  info.updatedAt = (byPerson ? turn.now() : turn.scheduledAt).toISOString();
  (await tx.doc(ClockDoc, id)).at = info.updatedAt;
  await markUnrecorded(tx, { id: String(id), owner: person, at: info.updatedAt });
  if (byPerson) {
    // Only the person's own reply means they have read what came before.
    setUnread(info, person, false);
    if (info.title === "") {
      info.title = titleFrom(turn.message);
    }
    await heardFrom(tx, String(id));
  }
  await indexConversation(tx, id, info);
}

/** Marks a finished reply for everyone in the conversation. One deleted meanwhile stays gone. */
export async function markUnread(store: Store, id: ConversationId, reply?: string): Promise<void> {
  if (store.ids.has(String(id))) {
    await store.harness.commit(async (tx) => markUnreadIn(tx, id, reply), context);
  }
}

/** Update the conversation and its listings in the same commit as a routine outcome. */
export async function markUnreadIn(tx: Tx, id: ConversationId, reply?: string): Promise<void> {
  const info = await tx.doc(InfoDoc, id);
  if (info.owner !== "") {
    const words = reply === undefined ? "" : withoutTags(reply).replace(/\s+/g, " ").trim();
    for (const person of peopleIn(info)) {
      await markFor(tx, { id, info, person }, true, words);
    }
  }
}

/** Clears one person's mark, once they open the conversation. */
export async function markReadBy(store: Store, id: ConversationId, email: string): Promise<void> {
  if (store.ids.has(String(id))) {
    await store.harness.commit(async (tx) => {
      const info = await tx.doc(InfoDoc, id);
      await markFor(tx, { id, info, person: await standsFor(store, info, email) }, false, "");
    }, context);
  }
}

async function markFor(
  tx: Tx,
  at: { readonly id: ConversationId; readonly info: ConversationInfo; readonly person: string },
  unread: boolean,
  words: string,
): Promise<void> {
  const index = await tx.doc(OwnerIndexDoc, at.person, null);
  const listed = index.conversations[String(at.id)];
  if (listed === undefined) {
    return;
  }
  setUnread(at.info, at.person, unread);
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

/** Whom the owner invited who is still in it, or undefined for a chat that was never shared. */
const invitedIn = ({ shared, members = {} }: ConversationInfo): string[] | undefined =>
  shared === true ? Object.keys(members) : undefined;

/**
 * Deletes the person's conversation, as far as Pi Durable allows (#75). Its run stops, and it
 * leaves the person's list and every lookup, and Dipper's own documents about it are retired, which
 * in SQLite storage deletes their contents. Pi Durable keeps transcript entries for good: its
 * storage has no way to remove a conversation or an entry, so the messages stay in the file.
 * `before` hears who loses a chat that was ever shared, and again at the end, since someone can be
 * invited or leave meanwhile.
 */
/** Retires a conversation under its floor lock, unlisting everyone in it. */
export async function retireConversation(
  store: Store,
  conversation: Conversation,
): Promise<{ readonly removed: boolean; readonly losing: string[] | undefined }> {
  const id = String(conversation.id);
  let losing: string[] | undefined;
  const removed = await withFloor(conversation, async () => {
    // Another call can delete it first, while this one waits.
    if (!store.ids.has(id)) {
      return false;
    }
    await conversation.abort(context);
    await store.harness.commit(async (tx) => {
      const now = await tx.doc(InfoDoc, conversation.id);
      losing = invitedIn(now);
      for (const person of peopleIn(now)) {
        await unlist(tx, conversation.id, person);
      }
      await clearMark(tx, { id });
      await forgetFollowed(tx, id);
      await tx.retireDoc(InfoDoc, conversation.id);
      await tx.retireDoc(PageDoc, conversation.id);
      await tx.retireDoc(ClockDoc, conversation.id);
      await tx.retireDoc(WaitingDoc, conversation.id);
      await retireQuestions(tx, conversation.id);
    }, context);
    store.ids.delete(id);
    return true;
  });
  return { removed, losing };
}

export async function deleteConversation(
  store: Store,
  email: string,
  id: string,
  before: BeforeAccess,
): Promise<boolean> {
  const conversation = await findConversation(store, email, id);
  if (conversation === undefined) {
    return false;
  }
  const info = await infoFor(store, id);
  if (info === undefined || !(await runsChat(store.workspace, info, email))) {
    throw new OwnerOnly("remove it. You can leave it instead");
  }
  const invited = invitedIn(info);
  if (invited !== undefined) {
    await before(invited);
  }
  // With the floor held, or stopping the run would start the next person's (floor.ts).
  const { removed, losing } = await retireConversation(store, conversation);
  if (removed && losing !== undefined) {
    await before(losing);
  }
  return removed;
}
