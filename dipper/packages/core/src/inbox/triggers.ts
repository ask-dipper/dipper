// Which routines a new message starts, and the message each one reads. The inbox says here what it
// needs to know of a routine, so it never imports routines/, which reads the inbox.
import type { InboxMessage, InboxThread } from "./schema.ts";
import type { Arrival, InboxStore } from "./store.ts";

/** What the inbox reads of a routine. */
export interface InboxRoutine {
  readonly id: string;
  readonly kind: "recurring" | "one_off";
  readonly state: "active" | "paused" | "completed";
}

/** How the inbox finds people's routines. The routine store is one. */
export interface InboxRoutines {
  readonly get: (id: string) => Promise<(InboxRoutine & { readonly owner: string }) | undefined>;
  readonly list: (filter: {
    readonly owner?: string;
    readonly conversation?: string;
  }) => Promise<
    readonly (InboxRoutine & { readonly senders?: readonly string[] | null | undefined })[]
  >;
}

/** The message that starts a routine. */
export interface InboxTrigger {
  readonly thread: string;
  readonly message: string;
  readonly sender: string;
  readonly subject: string;
  readonly text: string;
}

/** Only a new message, never a notification, membership change, receipt or routine reply. */
export async function arrivalsFor(
  store: Pick<InboxRoutines, "list"> | undefined,
  thread: InboxThread,
  message: InboxMessage,
): Promise<Arrival[]> {
  if (!store || message.routine !== undefined) {
    return [];
  }
  const others = thread.participants.filter((person) => person !== message.author);
  const matches = await Promise.all(
    others.map(async (owner) => {
      const routines = await store.list({ owner });
      return routines
        .filter((r) => r.state === "active" && r.senders?.includes(message.author) === true)
        .map(({ id }) => ({ routine: id, thread: thread.id, message: message.id }));
    }),
  );
  return matches.flat();
}

/** Resolve the original, still-visible message. Never copy thread history into the queue. */
export async function nextTrigger(
  inbox: InboxStore,
  routine: {
    readonly id: string;
    readonly owner: string;
    readonly senders?: readonly string[] | null | undefined;
  },
): Promise<InboxTrigger | undefined> {
  const ref = await inbox.next(routine.id);
  if (!ref) {
    return undefined;
  }
  const item = await inbox.get(routine.owner, ref.thread);
  const sent = item?.messages.find((m) => m.id === ref.message);
  if (
    !item ||
    !sent ||
    sent.routine !== undefined ||
    routine.senders?.includes(sent.author) !== true
  ) {
    await inbox.consumed(routine.id, ref.message);
    return undefined;
  }
  return {
    thread: ref.thread,
    message: sent.id,
    sender: sent.author,
    subject: item.subject,
    text: sent.text,
  };
}
