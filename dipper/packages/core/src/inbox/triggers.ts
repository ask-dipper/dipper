import type { RoutineTrigger } from "../routines/runner.ts";
import type { Routine } from "../routines/schema.ts";
import type { RoutineStore } from "../routines/store.ts";
import type { InboxMessage, InboxThread } from "./schema.ts";
import type { Arrival, InboxStore } from "./store.ts";

/** Only a new message, never a notification, membership change, receipt or routine reply. */
export async function arrivalsFor(
  store: RoutineStore | undefined,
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
  routine: Routine,
): Promise<RoutineTrigger | undefined> {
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
