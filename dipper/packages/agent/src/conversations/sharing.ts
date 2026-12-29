// What people in a shared chat see of it beside its history (concept/chat.md#shared-chats): who is
// in it, whom Dipper answers now, and whose messages wait.
import type { Conversation } from "@earendil-works/pi-durable";
import type { ChatPerson, HistoryItem, QueuedMessage, Sharing } from "@dipper/core/browser";
import { personKey } from "@dipper/core";
import { peopleIn, runsChat } from "./access.ts";
import type { Store } from "./conversations.ts";
import type { ConversationInfo, WaitingMessage } from "./docs.ts";
import { holderOf, waitingIn } from "./floor.ts";
import { wordsOf } from "./left-message.ts";

function queued(waiting: WaitingMessage): QueuedMessage[] {
  const words = wordsOf(waiting);
  const { id, by, at } = waiting;
  return words === undefined ? [] : [{ message: id, by, at, ...words }];
}

/** What to show, or undefined for a chat that was never shared. */
export async function sharingOf(
  store: Store,
  { email, conversation }: { readonly email: string; readonly conversation: Conversation },
  info: ConversationInfo | undefined,
  history: readonly HistoryItem[] = [],
): Promise<Sharing | undefined> {
  if (info?.shared !== true) {
    return undefined;
  }
  const { workspace } = store;
  const you = personKey(email);
  const runs = info.owner !== you && (await runsChat(workspace, info, you));
  const now = peopleIn(info);
  const wrote = history.flatMap((item) =>
    (item.type === "person" || item.type === "answers") && item.by !== undefined ? [item.by] : [],
  );
  const others = [...new Set(wrote)].filter((each) => !now.includes(each));
  // Whoever looks after a routine writes in its chat without being invited to it.
  const still = await Promise.all(others.map(async (each) => runsChat(workspace, info, each)));
  const left = others.filter((_each, index) => still[index] !== true);
  const keepers = others.filter((each) => !left.includes(each));
  const person = async (each: string): Promise<ChatPerson> => {
    const name = await workspace.nameOf(each);
    return {
      email: each,
      ...(name === undefined ? {} : { name }),
      ...(each === info.owner ? { owner: true } : {}),
      ...(keepers.includes(each) ? { keeps: true } : {}),
      ...(left.includes(each) ? { left: true } : {}),
    };
  };
  const holder = await holderOf(store, conversation);
  return {
    you,
    ...(runs ? { runs: true } : {}),
    people: await Promise.all([...now, ...keepers, ...left].map(person)),
    queue: (await waitingIn(store, conversation)).flatMap(queued),
    ...(holder?.running === true ? { answering: holder.by } : {}),
    ...(info.ownerLeft === true || !(await workspace.lists(info.owner)) ? { readOnly: true } : {}),
  };
}
