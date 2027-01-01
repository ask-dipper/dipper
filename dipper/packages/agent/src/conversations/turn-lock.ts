// The one lock on what a conversation does next: starting a turn in it, and deleting it. In a file of
// its own, since both conversations.ts and what starts turns take it.
import type { Conversation } from "@earendil-works/pi-durable";
import { inTurn } from "@dipper/core";

/** Does the work while nothing else can start a turn in the conversation, or delete it. */
export async function withTurnLock<T>(
  { id }: Pick<Conversation, "id">,
  work: () => Promise<T>,
): Promise<T> {
  return inTurn(`chat:${String(id)}`, undefined, work);
}
