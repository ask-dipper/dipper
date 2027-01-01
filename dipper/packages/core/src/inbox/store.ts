import { inTurn } from "../in-turn.ts";
import type { InboxItem, InboxMark, InboxMessage, InboxRow, InboxThread } from "./schema.ts";

export type Delivery =
  /** Leaves each read and Done state alone. */
  | { readonly preserve: true }
  /** Nothing is left to answer or read. */
  | { readonly retire: true };

/** save returns false on a version conflict. */
export interface InboxStore {
  readonly list: (person: string) => Promise<InboxRow[]>;
  readonly get: (person: string, id: string) => Promise<InboxItem | undefined>;
  readonly count: (person: string) => Promise<number>;
  readonly save: (thread: InboxThread, delivery?: Delivery) => Promise<boolean>;
  readonly mark: (person: string, change: InboxMark) => Promise<boolean>;
  /** Removes this person's suggestions with these IDs. Any other kind of item stays. */
  readonly withdraw: (person: string, ids: readonly string[]) => Promise<void>;
  /** Removes every Inbox row belonging to this email so a reused address inherits none. */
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

export const preserve = (delivery?: Delivery): boolean =>
  delivery !== undefined && "preserve" in delivery;

export function delivered(thread: InboxThread, delivery?: Delivery): InboxItem {
  const done = delivery !== undefined && "retire" in delivery;
  return { ...thread, unread: !done, done, needsAnswer: needsAnswer(thread.messages) };
}

function memoryReads(
  threads: Map<string, Map<string, InboxItem>>,
): Pick<InboxStore, "get" | "list" | "count"> {
  return {
    list: async (person) => {
      const rows = Array.from(threads.values()).flatMap((members) => {
        const item = members.get(person);
        return item ? [rowOf(item)] : [];
      });
      return Promise.resolve(
        structuredClone(rows.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))),
      );
    },
    get: async (person, id) => Promise.resolve(structuredClone(threads.get(id)?.get(person))),
    count: async (person) =>
      Promise.resolve(
        [...threads.values()].filter((members) => {
          const item = members.get(person);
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
        const prior = threads.get(thread.id);
        const previous = prior?.values().next().value;
        if ((previous ? previous.version : 0) !== thread.version - 1) {
          return Promise.resolve(false);
        }
        const item = delivered(thread, delivery);
        const old = prior?.get(thread.starter);
        if (old && preserve(delivery)) {
          item.unread = old.unread;
          item.done = old.done;
        }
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
    withdraw: async (person, ids) => {
      for (const id of ids) {
        if (threads.get(id)?.get(person)?.source === "suggestion") {
          threads.delete(id);
        }
      }
      return Promise.resolve();
    },
    forgetPerson: async (person) => {
      for (const members of threads.values()) {
        members.delete(person);
      }
      return Promise.resolve();
    },
  };
}
