import type { InboxPermission } from "./content.ts";
import type { InboxItem, InboxMark, InboxMessage, InboxRow, InboxThread } from "./schema.ts";

export interface Arrival {
  readonly routine: string;
  readonly thread: string;
  readonly message: string;
}

/** A receipt must not mark a new arrival read. Mail status changes leave all flags alone. */
export type Delivery =
  | string
  | { readonly preserve: string | true }
  /** Nothing is left to answer or read. */
  | { readonly retire: true };

export function preserve(person: string, delivery?: Delivery): boolean {
  return (
    typeof delivery === "object" &&
    "preserve" in delivery &&
    (delivery.preserve === true || delivery.preserve === person)
  );
}

/** save returns false on a version conflict. */
export interface InboxStore {
  /** A private conversation reference belongs only to its reader, never to the shared body. */
  readonly discussion: (person: string, id: string) => Promise<string | undefined>;
  readonly linkDiscussion: (
    person: string,
    id: string,
    old: string | undefined,
    conversation: string,
  ) => Promise<boolean>;
  readonly permissions: (owner: string) => Promise<InboxPermission[]>;
  readonly grant: (owner: string, permission: InboxPermission) => Promise<void>;
  readonly revoke: (owner: string, id: string) => Promise<void>;
  readonly remove: (owner: string, id: string, version: number) => Promise<boolean>;
  readonly list: (person: string) => Promise<InboxRow[]>;
  readonly get: (person: string, id: string) => Promise<InboxItem | undefined>;
  readonly next: (routine: string) => Promise<Arrival | undefined>;
  readonly consumed: (routine: string, message: string) => Promise<void>;
  readonly count: (person: string) => Promise<number>;
  readonly save: (
    thread: InboxThread,
    readBy?: Delivery,
    arrivals?: readonly Arrival[],
  ) => Promise<boolean>;
  readonly mark: (person: string, change: InboxMark) => Promise<boolean>;
  /**
   * Changes the messages of every thread that shares a chart or an answer, and says how many
   * threads changed. Their versions stay, so a reply someone is writing still sends.
   */
  readonly rewrite: (change: (message: InboxMessage) => InboxMessage) => Promise<number>;
}

/** The thread changed, or undefined where the change leaves it as it was. */
export function rewritten<T extends InboxThread>(
  thread: T,
  change: (message: InboxMessage) => InboxMessage,
): T | undefined {
  const messages = thread.messages.map(change);
  return JSON.stringify(messages) === JSON.stringify(thread.messages)
    ? undefined
    : { ...thread, messages };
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
  return { ...header, preview: last?.proof !== undefined ? "Dipper replied" : (last?.text ?? "") };
}

/** Whether the thread waits for this person: an open question, or a request only they can answer. */
export const needsAnswerFrom = (messages: readonly InboxMessage[], person: string): boolean =>
  messages.at(-1)?.question === true ||
  messages.some(
    ({ request }) =>
      request?.to === person && (request.state === "pending" || request.state === "changed"),
  );

export function delivered(thread: InboxThread, person: string, readBy?: Delivery): InboxItem {
  const done = typeof readBy === "object" && "retire" in readBy;
  return {
    ...thread,
    unread: !done && person !== readBy,
    done,
    needsAnswer: needsAnswerFrom(thread.messages, person),
  };
}

function memoryPermissions(): Pick<InboxStore, "permissions" | "grant" | "revoke"> {
  const grants = new Map<string, InboxPermission[]>();
  return {
    permissions: async (owner) => Promise.resolve(structuredClone(grants.get(owner) ?? [])),
    grant: async (owner, permission) => {
      grants.set(owner, [...(grants.get(owner) ?? []), structuredClone(permission)]);
      return Promise.resolve();
    },
    revoke: async (owner, id) => {
      grants.set(
        owner,
        (grants.get(owner) ?? []).filter((grant) => grant.id !== id),
      );
      return Promise.resolve();
    },
  };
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

type PrivateLinks = Pick<InboxStore, "discussion" | "linkDiscussion">;

function memoryDiscussions(
  threads: Map<string, Map<string, InboxItem>>,
  discussions: Map<string, Map<string, string>>,
): PrivateLinks {
  return {
    discussion: async (person, id) => Promise.resolve(discussions.get(id)?.get(person)),
    linkDiscussion: async (person, id, old, conversation) => {
      const links = discussions.get(id) ?? new Map<string, string>();
      if (threads.get(id)?.has(person) !== true || links.get(person) !== old) {
        return Promise.resolve(false);
      }
      links.set(person, conversation);
      discussions.set(id, links);
      return Promise.resolve(true);
    },
  };
}

interface MemoryInbox extends InboxStore {
  readonly keepSenders: (routine: string, senders: readonly string[]) => void;
}

function keepSenders(
  queue: Map<string, Arrival>,
  threads: Map<string, Map<string, InboxItem>>,
): MemoryInbox["keepSenders"] {
  return (id, senders) => {
    for (const [key, ref] of queue) {
      if (ref.routine !== id) {
        continue;
      }
      const item = threads.get(ref.thread)?.values().next().value;
      const original = item?.messages.find((message) => message.id === ref.message);
      if (!original || !senders.includes(original.author)) {
        queue.delete(key);
      }
    }
  };
}

function memoryArrivals(
  queue: Map<string, Arrival>,
  threads: Map<string, Map<string, InboxItem>>,
): Pick<MemoryInbox, "keepSenders" | "next" | "consumed"> {
  return {
    keepSenders: keepSenders(queue, threads),
    next: async (routine) =>
      Promise.resolve([...queue.values()].find((event) => event.routine === routine)),
    consumed: async (routine, message) => {
      queue.delete(`${routine}:${message}`);
      return Promise.resolve();
    },
  };
}

function memberCopies(
  thread: InboxThread,
  prior: Map<string, InboxItem> | undefined,
  readBy?: Delivery,
) {
  const members = new Map<string, InboxItem>();
  for (const person of thread.participants) {
    const item = delivered(thread, person, readBy);
    const old = prior?.get(person);
    if (old && preserve(person, readBy)) {
      item.unread = old.unread;
      item.done = old.done;
    }
    members.set(person, structuredClone(item));
  }
  return members;
}

export function memoryInbox(): MemoryInbox {
  const queue = new Map<string, Arrival>();
  const threads = new Map<string, Map<string, InboxItem>>();
  const discussions = new Map<string, Map<string, string>>();
  return {
    ...memoryArrivals(queue, threads),
    ...memoryPermissions(),
    ...memoryDiscussions(threads, discussions),
    remove: async (owner, id, version) => {
      const item = threads.get(id)?.get(owner);
      const removed = item?.starter === owner && item.version === version && threads.delete(id);
      if (removed) {
        discussions.delete(id);
        for (const [key, event] of queue) {
          if (event.thread === id) {
            queue.delete(key);
          }
        }
      }
      return Promise.resolve(removed);
    },
    ...memoryReads(threads),
    save: async (thread, readBy, arrivals = []) => {
      const prior = threads.get(thread.id);
      const previous = prior?.values().next().value;
      if ((previous ? previous.version : 0) !== thread.version - 1) {
        return Promise.resolve(false);
      }
      threads.set(thread.id, memberCopies(thread, prior, readBy));
      for (const event of arrivals) {
        queue.set(`${event.routine}:${event.message}`, event);
      }
      return Promise.resolve(true);
    },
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
    rewrite: async (change) => {
      const changed = [...threads.values()].filter((members) => {
        const items = [...members].flatMap(([person, item]) => {
          const next = rewritten(item, change);
          return next === undefined ? [] : [[person, next] as const];
        });
        for (const [person, next] of items) {
          members.set(person, next);
        }
        return items.length > 0;
      });
      return Promise.resolve(changed.length);
    },
  };
}
