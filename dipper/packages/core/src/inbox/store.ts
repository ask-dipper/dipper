import { inTurn } from "../in-turn.ts";
import type { WorkStore } from "../kernel/store.ts";
import type { InboxItem, InboxMark, InboxMessage, InboxRow, InboxThread } from "./schema.ts";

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

/** Start or answer work only after winning the thread version. Postgres supplies
 * the work store in the same transaction. Standalone uses the caller's memory store. */
export type ChangeWork = (work?: WorkStore) => Promise<void>;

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
  readonly list: (person: string) => Promise<InboxRow[]>;
  readonly get: (person: string, id: string) => Promise<InboxItem | undefined>;
  readonly count: (person: string) => Promise<number>;
  readonly save: (
    thread: InboxThread,
    readBy?: Delivery,
    changeWork?: ChangeWork,
  ) => Promise<boolean>;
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

/** Only a reviewed request has a second reader. */
export function readers(thread: InboxThread): string[] {
  const approver = thread.source === "approval" ? thread.messages[0]?.request?.to : undefined;
  return approver === undefined ? [thread.starter] : [thread.starter, approver];
}

function approvalPreview(state: string): string {
  switch (state) {
    case "pending":
      return "Waiting for approval";
    case "changed":
      return "Target changed. Review again.";
    case "declined":
      return "Declined";
    default:
      return "Open for the latest status";
  }
}

export function rowOf(item: InboxItem): InboxRow {
  const { messages, ...header } = availableChat(item);
  const last = messages.at(-1);
  const preview = last?.request ? approvalPreview(last.request.state) : last?.text;
  return { ...header, preview: preview ?? "" };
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

function memberCopies(
  thread: InboxThread,
  prior: Map<string, InboxItem> | undefined,
  readBy?: Delivery,
) {
  const members = new Map<string, InboxItem>();
  for (const person of readers(thread)) {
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

export function memoryInbox(): InboxStore {
  const threads = new Map<string, Map<string, InboxItem>>();
  const discussions = new Map<string, Map<string, string>>();
  return {
    ...memoryDiscussions(threads, discussions),
    ...memoryReads(threads),
    save: async (thread, readBy, changeWork) =>
      inTurn(`inbox:${thread.id}`, undefined, async () => {
        const prior = threads.get(thread.id);
        const previous = prior?.values().next().value;
        if ((previous ? previous.version : 0) !== thread.version - 1) {
          return false;
        }
        await changeWork?.();
        threads.set(thread.id, memberCopies(thread, prior, readBy));
        return true;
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
      for (const links of discussions.values()) {
        links.delete(person);
      }
      return Promise.resolve();
    },
  };
}
