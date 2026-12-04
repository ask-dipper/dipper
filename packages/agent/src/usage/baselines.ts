// What a conversation had used before this process, for a usage ledger that doesn't outlast it.
// Such a ledger starts empty while the conversations persist, so a conversation's first record
// would otherwise book its whole life again. Its use is read once, just before its first run here,
// and the ledger's rows are read on top of it (spending.ts). A run the last process left
// unrecorded, or one the Harness resumed, is in that reading, so is not booked.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { UsageDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import type { UsageLedger } from "@dipper/core";
import type { ConversationUsage } from "./spending.ts";

const context = BACKGROUND_CONTEXT;

export interface Baselines {
  /** Reads the conversation's use so far, the first time it is called for one from before. */
  readonly take: (id: string) => Promise<void>;
  /** The use read for the conversation, or undefined for one this process made. */
  readonly of: (id: string) => Promise<ConversationUsage | undefined>;
}

/**
 * Baselines for the conversations that were in storage when the agent opened, each `read` from
 * storage by its ID there.
 */
export function baselines<Id>(
  read: (conversation: Id) => Promise<ConversationUsage | undefined>,
  before: ReadonlyMap<string, Id>,
): Baselines {
  const waiting = new Map(before);
  const taken = new Map<string, Promise<ConversationUsage | undefined>>();
  const take = async (id: string): Promise<void> => {
    const conversation = waiting.get(id);
    if (conversation !== undefined) {
      waiting.delete(id);
      // A reading that fails is forgotten, so the conversation's next run reads it again.
      const reading = read(conversation);
      taken.set(id, reading);
      reading.catch(() => {
        taken.delete(id);
        waiting.set(id, conversation);
      });
    }
    await taken.get(id);
  };
  return {
    take,
    of: async (id) => {
      await take(id);
      return taken.get(id);
    },
  };
}

/** No baselines, for a ledger that keeps its rows: they are all that came before. */
const NONE: Baselines = {
  take: async () => Promise.resolve(),
  of: async () => Promise.resolve(undefined),
};

/** Baselines where the ledger's rows go with the process, and none where they last or it has none. */
export function baselinesFor(
  ledger: UsageLedger | undefined,
  harness: Harness,
  before: ReadonlyMap<string, ConversationId>,
): Baselines {
  const read = async (conversation: ConversationId) =>
    harness.snapshot(UsageDoc, conversation, context);
  return ledger?.lasts === false ? baselines(read, before) : NONE;
}
