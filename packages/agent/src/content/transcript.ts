// Read Pi Durable's transcript without interpreting its messages, images or command results.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type {
  Conversation,
  Cursor,
  EntryId,
  EntryQuery,
  EntryRecord,
} from "@earendil-works/pi-durable";

export type Transcript = Pick<Conversation, "entries">;

async function* pages(
  conversation: Transcript,
  query: Omit<EntryQuery, "conversationId">,
  limit: number,
  context: Context,
): AsyncGenerator<readonly EntryRecord[]> {
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries(query, limit, cursor, context);
    yield page.items;
    cursor = page.next;
  } while (cursor !== undefined);
}

/** Visit the whole transcript in order, one page at a time. */
export async function readTranscript(
  conversation: Transcript,
  visit: (entry: EntryRecord) => void,
  context: Context = BACKGROUND_CONTEXT,
): Promise<void> {
  for await (const entries of pages(conversation, { order: "ascending" }, 200, context)) {
    for (const entry of entries) {
      visit(entry);
    }
  }
}

/** Read back from the newest entry or an inclusive upper bound. Stop fetching when the caller stops. */
export async function* newestFirst(
  conversation: Transcript,
  newest?: EntryId,
): AsyncGenerator<EntryRecord> {
  const bound = newest === undefined ? {} : { maxEntryId: newest };
  for await (const entries of pages(
    conversation,
    { order: "descending", ...bound },
    100,
    BACKGROUND_CONTEXT,
  )) {
    yield* entries;
  }
}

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
