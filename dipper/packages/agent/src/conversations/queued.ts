// What waits in a conversation's queue when its run has to stop, for a question or the turn limit
// (hooks/run-limits.ts). A message the person sent goes on in place of the question. A turn of
// Dipper's own, such as a followed run's note, waits for the question's answer.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { InboxDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import { InfoDoc } from "./docs.ts";
import { MESSAGE_ENTRY } from "./message-entry.ts";
import { closeQuestions, submitAnswers } from "./questions-state.ts";

const context = BACKGROUND_CONTEXT;

/** An entry that says nothing, to have Pi read the queue. */
const RESUME_ENTRY = "dipper.resume";

type Mode = "steer" | "followUp";

/** Whether an input in one of these modes is queued: the person's own, when a question waits. */
async function waits(
  harness: Harness,
  id: ConversationId,
  { modes, asked }: { readonly modes: readonly Mode[]; readonly asked: boolean },
): Promise<boolean> {
  const inbox = await harness.snapshot(InboxDoc, id, context);
  return (inbox?.items ?? []).some(
    (item) =>
      item.mode !== "write" &&
      modes.includes(item.mode) &&
      (!asked || item.entry?.kind === MESSAGE_ENTRY),
  );
}

/**
 * Whether a queued message joins the run as this round ends, so the run goes on. It closes the
 * questions the round asked, as a message sent after them would.
 */
export async function queuedGoesOn(
  harness: Harness,
  id: ConversationId,
  asked: boolean,
): Promise<boolean> {
  // Only a steer joins a run. Answers wait until it ends.
  if (!(await waits(harness, id, { modes: ["steer"], asked }))) {
    return false;
  }
  const conversation = asked ? await harness.conversation(id, context) : undefined;
  if (conversation !== undefined) {
    const heldBack = await conversation.commit(
      async (tx) => closeQuestions(tx, id, (await tx.doc(InfoDoc, id)).owner),
      context,
    );
    await submitAnswers(conversation, heldBack);
  }
  return true;
}

/** Starts a run for what is still queued once a run was stopped. */
export async function resumeQueued(
  harness: Harness,
  id: ConversationId,
  asked: boolean,
): Promise<void> {
  if (await waits(harness, id, { modes: ["steer", "followUp"], asked })) {
    const conversation = await harness.conversation(id, context);
    // Pi reads an idle conversation's queue only as something new comes in.
    await conversation?.submit(
      { type: "write", entry: { kind: RESUME_ENTRY, model: [] } },
      context,
    );
  }
}
