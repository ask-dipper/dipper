import { inTurn } from "../in-turn.ts";
import type { InboxItem, InboxMark, InboxMessage, InboxRow, InboxThread } from "./schema.ts";

/** Nothing is left to answer or read. */
export interface Delivery {
  readonly retire: true;
}

/** save returns false on a version conflict. */
export interface InboxStore {
  readonly list: (person: string) => Promise<InboxRow[]>;
  readonly get: (person: string, id: string) => Promise<InboxItem | undefined>;
  readonly count: (person: string) => Promise<number>;
  readonly save: (thread: InboxThread, delivery?: Delivery) => Promise<boolean>;
  readonly mark: (person: string, change: InboxMark) => Promise<boolean>;
  /**
   * Takes this email off every Inbox item, so a reused address inherits none. The items' words are
   * kept (concept/privacy-and-retention.md).
   */
  readonly forgetPerson: (person: string) => Promise<void>;
}
/** While an alert is waiting for chat, show its up-to-date stored notices. */
export function availableChat(item: InboxItem): InboxItem {
  if (item.source !== "alert" || !item.messages.at(-1)?.pendingNotice) {
    return item;
  }
  const { conversation, ...fallback } = item;
  return fallback;
}

export function rowOf(item: InboxItem): InboxRow {
  const { messages, ...header } = availableChat(item);
  const last = messages.at(-1);
  return { ...header, preview: last?.text ?? "" };
}

/** Whether the thread waits for its person: an open question. */
const needsAnswer = (messages: readonly InboxMessage[]): boolean =>
  messages.at(-1)?.question === true;

export function delivered(thread: InboxThread, delivery?: Delivery): InboxItem {
  const done = delivery !== undefined;
  return { ...thread, unread: !done, done, needsAnswer: needsAnswer(thread.messages) };
}

/** Suggestion items from before stay kept, and nobody is shown one. */
function memoryReads(
  threads: Map<string, Map<string, InboxItem>>,
): Pick<InboxStore, "get" | "list" | "count"> {
  const shown = (members: Map<string, InboxItem>, person: string): InboxItem | undefined => {
    const item = members.get(person);
    return item?.source === "suggestion" ? undefined : item;
  };
  return {
    list: async (person) => {
      const rows = Array.from(threads.values()).flatMap((members) => {
        const item = shown(members, person);
        return item ? [rowOf(item)] : [];
      });
      return Promise.resolve(
        structuredClone(rows.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))),
      );
    },
    get: async (person, id) => {
      const members = threads.get(id);
      return Promise.resolve(members && structuredClone(shown(members, person)));
    },
    count: async (person) =>
      Promise.resolve(
        [...threads.values()].filter((members) => {
          const item = shown(members, person);
          return item?.unread === true && !item.done;
        }).length,
      ),
  };
}

export function memoryInbox(): InboxStore {
  const threads = new Map<string, Map<string, InboxItem>>();
  return {
    ...memoryReads(threads),
    save: async (thread, delivery) =>
      inTurn(`inbox:${thread.id}`, undefined, async () => {
        const previous = threads.get(thread.id)?.values().next().value;
        if ((previous ? previous.version : 0) !== thread.version - 1) {
          return Promise.resolve(false);
        }
        const item = delivered(thread, delivery);
        threads.set(thread.id, new Map([[thread.starter, structuredClone(item)]]));
        return Promise.resolve(true);
      }),
    mark: async (person, change) => {
      const members = threads.get(change.id);
      const old = members?.get(person);
      if (!old || (change.version !== undefined && change.version !== old.version)) {
        return Promise.resolve(false);
      }
      const done = change.done ?? old.done;
      const unread = change.unread ?? (done ? false : old.unread);
      members?.set(person, { ...old, unread, done });
      return Promise.resolve(true);
    },
    forgetPerson: async (person) => {
      for (const members of threads.values()) {
        members.delete(person);
      }
      return Promise.resolve();
    },
  };
}
