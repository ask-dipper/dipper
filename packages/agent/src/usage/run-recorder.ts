// Records each conversation's runs in the usage ledger once the conversation is idle, whether or
// not anyone watches it. Records for one conversation run one after another, so each reads the
// rows the last one wrote; recordRun itself keeps records on one ledger, from any conversation,
// from overlapping, so a month's alerts fire once. When the agent opens it does the same for each conversation still
// marked unrecorded (unrecorded.ts), since a record still waiting when the last process stopped
// was never written, and a run the Harness resumed was never queued
// (concept/models-and-usage.md#the-usage-ledger).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, Harness } from "@earendil-works/pi-durable";
import { readUsage } from "./conversation.ts";
import { recordRun, type Spending } from "./spending.ts";
import { clearMark, markOf } from "./unrecorded.ts";

const context = BACKGROUND_CONTEXT;

export interface RunRecorder {
  /**
   * Records what the ledger lacks of the conversation once it is idle: its next run, or what the
   * last process left, in the month of `at`, its last message. Returns at once.
   */
  readonly record: (conversation: Conversation, person: string, at?: Date) => void;
  /** Stops reporting failures, as the Harness closes under any record still waiting. */
  readonly close: () => void;
}

export function runRecorder(
  spending: Spending,
  harness: () => Harness,
  report: (error: unknown) => void,
): RunRecorder {
  const chains = new Map<string, Promise<void>>();
  let closed = false;
  const record = async (conversation: Conversation, person: string, at?: Date): Promise<void> => {
    await conversation.waitForIdle(context);
    const id = String(conversation.id);
    // Read before recording, so a message that comes meanwhile keeps its own mark.
    const mark = await markOf(harness(), id);
    const usage = await readUsage(harness(), conversation.id);
    const ended = { conversation: id, person, usage };
    await recordRun(spending, at === undefined ? ended : { ...ended, at });
    if (mark !== undefined) {
      await harness().commit(async (tx) => clearMark(tx, mark), context);
    }
  };
  const queue = (conversation: Conversation, person: string, at?: Date): void => {
    if (spending.ledger === undefined) {
      return;
    }
    const key = String(conversation.id);
    const next: Promise<void> = (chains.get(key) ?? Promise.resolve())
      .then(async () => record(conversation, person, at))
      .catch((error: unknown) => {
        // Once the agent closes, a record cut off is no loss: the conversation's next row
        // holds its use, since rows are read against what the ledger already has.
        if (!closed) {
          report(error);
        }
      })
      .finally(() => {
        if (chains.get(key) === next) {
          chains.delete(key);
        }
      });
    chains.set(key, next);
  };
  return {
    record: queue,
    close: () => {
      closed = true;
    },
  };
}
