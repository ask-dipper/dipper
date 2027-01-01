// Which message set off the turn a conversation is on: the input the model actually received, not
// the last one sent, which may still be queued or be withdrawn.
import type { Conversation, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { entryById, newestFirst } from "../content/transcript.ts";
import { followedSaidOf } from "./followed-entry-data.ts";
import { messageDataOf } from "./message-entry.ts";
import { routineTurnOf } from "./routine-entry-data.ts";

/** Whether the message is the person's answers to questions. */
function answers(entry: EntryRecord): boolean {
  const message = messageDataOf(entry);
  return message !== undefined && (message.sets ?? message.answered) !== undefined;
}

/** Answers continue the same request. An automatic follow-up may only use the instruction
 * it explicitly follows, never a later human message in that conversation. */
export async function turnEntry(
  conversation: Conversation,
  newest?: EntryId,
): Promise<EntryRecord | undefined> {
  for await (const entry of newestFirst(conversation, newest)) {
    const said = followedSaidOf(entry);
    if (said !== undefined) {
      const named = said === null ? entry : await entryById(conversation, said);
      // A run can follow an answer the person picked, which continues the request before it.
      return named !== undefined && answers(named) ? turnEntry(conversation, named.id) : named;
    }
    if (
      (messageDataOf(entry) !== undefined && !answers(entry)) ||
      routineTurnOf(entry) !== undefined
    ) {
      return entry;
    }
  }
  return undefined;
}

/**
 * Whether Dipper started the turn that reads up to `newest`, so it only reads: a routine's turn,
 * or a followed run's that goes on from one. A person's message or answer after it makes the turn
 * theirs again. Undefined when the transcript has neither.
 */
export async function startedByRoutine(
  conversation: Conversation,
  newest?: EntryId,
): Promise<boolean | undefined> {
  for await (const entry of newestFirst(conversation, newest)) {
    const said = followedSaidOf(entry);
    if (typeof said === "number") {
      const named = await entryById(conversation, said);
      // A run can follow an answer the person picked, which continues the request before it.
      return named !== undefined && answers(named)
        ? false
        : startedByRoutine(conversation, named?.id);
    }
    // A followed run that names no instruction, as a recurring routine's does, reads on back.
    if (said === undefined && messageDataOf(entry) !== undefined) {
      return false;
    }
    if (routineTurnOf(entry) !== undefined) {
      return true;
    }
  }
  return undefined;
}

/**
 * How something submits to a conversation that may be working. It joins the run under way, unless
 * a routine started that one: joining it would lend the routine's turn a person's say.
 */
export async function whenBusyIn(conversation: Conversation): Promise<"steer" | "followUp"> {
  return (await startedByRoutine(conversation)) === true ? "followUp" : "steer";
}
