// The one lock on what a conversation does next (floor.ts). In a file of its own, since deleting a
// conversation takes it too.
import type { Conversation } from "@earendil-works/pi-durable";
import { inTurn } from "@dipper/core";

/**
 * Does the work while nothing else can start a turn in the conversation, or end one person's part
 * in it. Whoever is found to have the turn then still has it, or it is over.
 */
export async function withFloor<T>(
  { id }: Pick<Conversation, "id">,
  work: () => Promise<T>,
): Promise<T> {
  return inTurn(`chat:${String(id)}`, undefined, work);
}
