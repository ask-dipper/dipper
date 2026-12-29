// Who is in a shared chat (concept/chat.md#shared-chats): the owner invites and removes people, and
// anyone can leave. Losing access takes back everything the person still had going there.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, ConversationId, Tx } from "@earendil-works/pi-durable";
import { CommandError, listed, personKey, type BeforeAccess } from "@dipper/core";
import { isMember, OwnerOnly, peopleIn, runsChat } from "./access.ts";
import {
  anyConversation,
  changeOwn,
  indexConversation,
  infoFor,
  ownConversation,
  retireConversation,
  unlist,
  type Store,
} from "./conversations.ts";
import { InfoDoc, OwnerIndexDoc, WaitingDoc, without, type ConversationInfo } from "./docs.ts";
import { holderOf } from "./floor.ts";
import { withFloor } from "./floor-lock.ts";
import { forgetStarted } from "./followed-runs.ts";
import { noteLine } from "./notice.ts";
import { dropAnswerer } from "./questions-state.ts";

const context = BACKGROUND_CONTEXT;

/** How many people one chat holds, its owner included. */
const MOST_PEOPLE = 20;

type Report = (error: unknown) => void;

/** Names come from the sign-in database. While it can't answer, the email does. */
async function named(store: Store, email: string, report: Report): Promise<string> {
  try {
    return (await store.workspace.nameOf(email)) ?? email;
  } catch (error) {
    report(error);
    return email;
  }
}

/**
 * Adds a line about a change that is already made, so a failure is only reported: it must not read
 * as a change that failed, nor hold up what else follows from it.
 */
async function noteChange(
  store: Store,
  { id, report }: { readonly id: string; readonly report: Report },
  line: (name: (email: string) => Promise<string>) => Promise<string>,
): Promise<void> {
  try {
    const conversation = await anyConversation(store, id);
    if (conversation !== undefined) {
      const words = await line(async (email) => named(store, email, report));
      await noteLine(conversation, words);
    }
  } catch (error) {
    report(error);
  }
}

/** Says in the chat who added whom. */
export async function noteAdded(
  store: Store,
  { email, ...chat }: { readonly email: string; readonly id: string; readonly report: Report },
  added: readonly string[],
): Promise<void> {
  if (added.length > 0) {
    await noteChange(
      store,
      chat,
      async (name) =>
        `${await name(personKey(email))} added ${listed(await Promise.all(added.map(name)))}`,
    );
  }
}

/** Says in the chat who left, or who removed whom. */
export async function noteGone(
  store: Store,
  { email, ...chat }: { readonly email: string; readonly id: string; readonly report: Report },
  person: string,
): Promise<void> {
  const by = personKey(email);
  const gone = personKey(person);
  await noteChange(store, chat, async (name) =>
    by === gone ? `${await name(gone)} left` : `${await name(by)} removed ${await name(gone)}`,
  );
}

/** Which of the people aren't in the chat yet, or a refusal when it can't hold them. */
function joining(info: ConversationInfo, people: readonly string[]): string[] {
  const inIt = peopleIn(info);
  const fresh = [...new Set(people.map(personKey))].filter((person) => !inIt.includes(person));
  const total = inIt.length + fresh.length;
  if (total > MOST_PEOPLE) {
    throw new CommandError(
      "invalid_input",
      `A chat holds ${String(MOST_PEOPLE)} people at most, its owner included. This would make ${String(total)}.`,
    );
  }
  return fresh;
}

async function mustShare({ workspace }: Store): Promise<void> {
  if (!(await workspace.sharing())) {
    throw new CommandError("forbidden", "An admin turned shared chats off for this workspace.");
  }
}

async function mustBeListed({ workspace }: Store, people: readonly string[]): Promise<void> {
  const [gone] = await workspace.lacks(people);
  if (gone !== undefined) {
    throw new CommandError("not_found", `${gone} isn't in this workspace any more.`);
  }
}

/** Who asks to change who is in which chat, and what to tell before it changes. */
interface Asked {
  readonly email: string;
  readonly id: string;
  readonly before: BeforeAccess;
}

/**
 * Adds the people, and gives the ones who weren't in it yet. All of them or none. Telling `before`
 * can take seconds, so the commit checks everything again.
 */
export async function invite(
  store: Store,
  { email, id, before }: Asked,
  people: readonly string[],
): Promise<string[]> {
  await mustShare(store);
  const conversation = await ownConversation(store, email, id);
  const by = personKey(email);
  const found = await infoFor(store, id);
  if (found === undefined || !(await runsChat(store.workspace, found, by))) {
    throw new OwnerOnly("do this");
  }
  const asked = joining(found, people);
  if (asked.length === 0) {
    return [];
  }
  await before(asked);
  const added: string[] = [];
  await changeOwn(store, conversation, email, async (info, tx) => {
    await mustShare(store);
    await mustBeListed(store, [by, ...asked]);
    added.splice(0, added.length, ...joining(info, asked));
    const at = store.now().toISOString();
    const members = { ...info.members };
    for (const person of added) {
      members[person] = { by, at, unread: true };
    }
    if (added.length > 0) {
      info.members = members;
      info.shared = true;
      await tx.doc(WaitingDoc, conversation.id);
      await indexConversation(tx, conversation.id, info);
    }
  });
  return added;
}

function mustBeIn(info: ConversationInfo | undefined, person: string): void {
  if (info === undefined || !isMember(info, person)) {
    throw new CommandError("not_found", `${person} isn't in this chat.`);
  }
}

/** Ends the person's part in the chat: the owner removes someone, or someone leaves. */
export async function removeMember(
  store: Store,
  { email, id, before }: Asked,
  person: string,
): Promise<void> {
  const by = personKey(email);
  const gone = personKey(person);
  const conversation = await memberChat(store, by, id, gone);
  const info = await infoFor(store, id);
  if (by !== gone && !(info !== undefined && (await runsChat(store.workspace, info, by)))) {
    throw new OwnerOnly("remove people from it");
  }
  if (info?.owner === gone) {
    throw new CommandError(
      "invalid_input",
      "The owner can't leave their own chat. They can remove it, or the people in it.",
    );
  }
  mustBeIn(info, gone);
  await before([gone]);
  await takeOut(store, conversation, gone);
}

/** Takes the person out of the chat, and ends what they have going in it. */
async function takeOut(store: Store, conversation: Conversation, gone: string): Promise<void> {
  await withFloor(conversation, async () => {
    await conversation.commit(async (tx) => {
      const now = await tx.doc(InfoDoc, conversation.id);
      mustBeIn(now, gone);
      now.members = without(now.members ?? {}, gone);
      await unlist(tx, conversation.id, gone);
      await indexConversation(tx, conversation.id, now);
      await dropWork(tx, conversation.id, gone);
      await forgetStarted(tx, String(conversation.id), gone);
    }, context);
    await stopFor(store, conversation, gone);
  });
}

/** Detaches an owner who left from a shared chat so coworkers keep it read-only and a reused email can't see it. */
async function detachOwner(store: Store, conversation: Conversation, gone: string): Promise<void> {
  await withFloor(conversation, async () => {
    await conversation.commit(async (tx) => {
      const now = await tx.doc(InfoDoc, conversation.id);
      if (now.owner !== gone || now.ownerLeft === true) {
        return;
      }
      now.ownerLeft = true;
      await unlist(tx, conversation.id, gone);
      await dropWork(tx, conversation.id, gone);
      await forgetStarted(tx, String(conversation.id), gone);
    }, context);
    await stopFor(store, conversation, gone);
  });
}

async function endOne(
  store: Store,
  id: string,
  person: string,
  left: (id: string) => Promise<void>,
): Promise<void> {
  const conversation = await anyConversation(store, id);
  const info = conversation === undefined ? undefined : await infoFor(store, id);
  if (conversation === undefined || info === undefined) {
    return;
  }
  if (isMember(info, person)) {
    await takeOut(store, conversation, person);
    await left(id);
  } else if (info.owner === person && info.ownerLeft !== true) {
    if (info.shared === true && Object.keys(info.members ?? {}).length > 0) {
      await detachOwner(store, conversation, person);
    } else {
      await retireConversation(store, conversation);
    }
    await left(id);
  }
}

/**
 * Ends someone's part in every chat when they leave: removes them from chats others invited them
 * to, detaches them from shared chats they owned (so coworkers keep them read-only), and retires
 * their private chats, so whoever gets their address next inherits none of them.
 */
export async function leaveAll(
  store: Store,
  email: string,
  left: (id: string) => Promise<void>,
): Promise<void> {
  const person = personKey(email);
  const index = await store.harness.snapshot(OwnerIndexDoc, person, context);
  const failures: unknown[] = [];
  for (const id of Object.keys(index?.conversations ?? {})) {
    try {
      await endOne(store, id, person, left);
    } catch (error) {
      // The owner can take them out, or delete the chat, meanwhile.
      if (!(error instanceof CommandError && error.code === "not_found")) {
        failures.push(error);
      }
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "Could not end someone's part in every chat.");
  }
}

/** Someone may leave even while the workspace has shared chats off. */
async function memberChat(
  store: Store,
  by: string,
  id: string,
  gone: string,
): Promise<Conversation> {
  const info = await infoFor(store, id);
  const leaving = by === gone && info !== undefined && isMember(info, by);
  const conversation = leaving ? await anyConversation(store, id) : undefined;
  return conversation ?? ownConversation(store, by, id);
}

/** Drops the person's waiting messages, and closes what only they could answer. */
async function dropWork(tx: Tx, id: ConversationId, person: string): Promise<void> {
  const waiting = await tx.doc(WaitingDoc, id);
  waiting.messages = waiting.messages.filter(({ by }) => by !== person);
  await dropAnswerer(tx, id, person);
}

/** Stops the run of the person, or anyone's in the owner's own chat. */
export async function stopRun(
  store: Store,
  email: string,
  conversation: Conversation,
): Promise<void> {
  const info = await infoFor(store, String(conversation.id));
  if (info?.shared !== true) {
    await conversation.abort(context);
    return;
  }
  const by = personKey(email);
  await withFloor(conversation, async () => {
    const holder = await holderOf(store, conversation);
    const theirs = holder?.by === by || (await runsChat(store.workspace, info, by));
    if (holder !== undefined && !theirs) {
      throw new CommandError(
        "forbidden",
        "Only the person Dipper is answering, or the owner of this chat, can stop it.",
      );
    }
    await conversation.abort(context);
  });
}

/** Stops the person's run. Called with the floor held, or the next person's could start first. */
async function stopFor(store: Store, conversation: Conversation, person: string): Promise<void> {
  if ((await holderOf(store, conversation))?.by === person) {
    await conversation.abort(context);
  }
}

/** Ends what the person has going in the chat, whoever is kept in it. */
async function endWork(store: Store, conversation: Conversation, person: string): Promise<void> {
  await withFloor(conversation, async () => {
    await conversation.commit(async (tx) => dropWork(tx, conversation.id, person), context);
    await stopFor(store, conversation, person);
  });
}

/** Which of the chats were ever shared, with who is in each. */
async function sharedOf(store: Store, ids: Iterable<string>) {
  const chats: { readonly id: string; readonly owner: string; readonly people: string[] }[] = [];
  for (const id of ids) {
    const info = await infoFor(store, id);
    if (info?.shared === true && info.owner !== "") {
      chats.push({ id, owner: info.owner, people: peopleIn(info) });
    }
  }
  return chats;
}

async function endAll(store: Store, id: string, people: readonly string[]): Promise<void> {
  const conversation = people.length === 0 ? undefined : await anyConversation(store, id);
  if (conversation !== undefined) {
    for (const person of people) {
      await endWork(store, conversation, person);
    }
  }
}

/**
 * Ends what everyone but the owners has going, once an admin turns shared chats off. Who is in
 * each chat is kept, so turning them on again gives it back.
 */
export async function closeShared(store: Store, ids: Iterable<string>): Promise<void> {
  for (const { id, owner, people } of await sharedOf(store, ids)) {
    await endAll(
      store,
      id,
      people.filter((each) => each !== owner),
    );
  }
}

/**
 * Ends what people who left the workspace have going in shared chats, and gives everyone who has
 * left. Those in `known` were seen to already.
 */
export async function closeForLeavers(
  store: Store,
  ids: Iterable<string>,
  known: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const chats = await sharedOf(store, ids);
  const gone = new Set<string>();
  for (const person of new Set(chats.flatMap(({ people }) => people))) {
    if (!(await store.workspace.lists(person))) {
      gone.add(person);
    }
  }
  for (const { id, people } of chats) {
    await endAll(
      store,
      id,
      people.filter((each) => gone.has(each) && !known.has(each)),
    );
  }
  return gone;
}
