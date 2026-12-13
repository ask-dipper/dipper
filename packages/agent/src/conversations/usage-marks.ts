// The conversations whose last run's use may be missing from the usage ledger, so that the agent,
// as it opens, records only those and never reads every conversation
// (concept/models-and-usage.md#the-usage-ledger).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Harness, Tx } from "@earendil-works/pi-durable";
import { UNRECORDED, UnrecordedDoc } from "./docs.ts";

const context = BACKGROUND_CONTEXT;

/** A conversation whose last run may not be recorded, with its owner and its last message's time. */
interface Unrecorded {
  readonly id: string;
  readonly owner: string;
  readonly at: string;
}

/** Marks the conversation's run as not yet recorded, in the commit that starts it. */
export async function markUnrecorded(tx: Tx, mark: Unrecorded): Promise<void> {
  (await tx.doc(UnrecordedDoc, UNRECORDED, null)).conversations[mark.id] = {
    owner: mark.owner,
    at: mark.at,
  };
}

/**
 * Remember which run is about to be recorded. A successful write clears only that mark.
 * The write runs outside the conversation transaction, so another turn can start meanwhile.
 */
export async function recordAndClear(
  harness: Harness,
  id: string,
  write: () => Promise<void>,
): Promise<void> {
  const doc = await harness.snapshot(UnrecordedDoc, UNRECORDED, context);
  const mark = doc?.conversations[id];
  await write();
  if (mark !== undefined) {
    await harness.commit(async (tx) => clearMark(tx, { id, at: mark.at }), context);
  }
}

/** Every conversation whose last run may not be recorded. */
export async function unrecorded(harness: Harness): Promise<Unrecorded[]> {
  const doc = await harness.snapshot(UnrecordedDoc, UNRECORDED, context);
  return Object.entries(doc?.conversations ?? {}).map(([id, mark]) => ({ id, ...mark }));
}

/**
 * Clears the mark once the run it marks is recorded, or the conversation is deleted. A mark a
 * newer message has replaced stays, since that message's run isn't recorded yet.
 */
export async function clearMark(
  tx: Tx,
  { id, at }: Pick<Unrecorded, "id"> & { at?: string },
): Promise<void> {
  const doc = await tx.doc(UnrecordedDoc, UNRECORDED, null);
  const mark = doc.conversations[id];
  if (mark !== undefined && (at === undefined || mark.at === at)) {
    doc.conversations = Object.fromEntries(
      Object.entries(doc.conversations).filter(([key]) => key !== id),
    );
  }
}
