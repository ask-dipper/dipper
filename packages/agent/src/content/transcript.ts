// Read Pi Durable's transcript without interpreting its messages, images or command results.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, EntryId, EntryRecord } from "@earendil-works/pi-durable";

export type Transcript = Pick<Conversation, "entries">;

const isEntryId = (value: number): value is EntryId => Number.isSafeInteger(value) && value > 0;

/** A reference can only name the exact entry in this conversation. */
export async function entryById(
  conversation: Transcript,
  id: number,
): Promise<EntryRecord | undefined> {
  if (!isEntryId(id)) {
    return undefined;
  }
  const page = await conversation.entries(
    { minEntryId: id, maxEntryId: id },
    1,
    undefined,
    BACKGROUND_CONTEXT,
  );
  return page.items.find((entry) => entry.id === id);
}
