// Which instruction started a turn (concept/commands.md). Followed runs keep the entry ID.
// The decision model reads the same instruction, with the preceding words for typed messages.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, EntryId, EntryRecord, Harness } from "@earendil-works/pi-durable";
import { entryById, newestFirst, type Transcript } from "../content/transcript.ts";
import { followedSaidOf } from "../follow/followed-entry-data.ts";
import { routineTurnOf } from "../routines/routine-entry-data.ts";
import { messageDataOf } from "./message-entry.ts";

interface Instruction {
  readonly id: EntryId;
  readonly kind: "message" | "routine";
  readonly text: string;
}

/**
 * Skip entries that started no turn. An answer on a card, a message without typed text
 * or a recurring routine starts a turn with no instruction, which stops the search.
 */
function ownInstruction(entry: EntryRecord): Instruction | "none" | "skip" {
  const data = messageDataOf(entry);
  if (data !== undefined) {
    const text = data.answered === undefined ? (data.text ?? "").trim() : "";
    return text === "" ? "none" : { id: entry.id, kind: "message", text };
  }
  const prompt = routineTurnOf(entry);
  if (prompt === undefined) {
    return "skip";
  }
  return prompt === null ? "none" : { id: entry.id, kind: "routine", text: prompt };
}

/** A followed run can carry only the original instruction its note names. */
async function instructionOf(
  conversation: Transcript,
  entry: EntryRecord,
): Promise<Instruction | "none" | "skip"> {
  const said = followedSaidOf(entry);
  if (said === undefined) {
    return ownInstruction(entry);
  }
  const named = said === null ? undefined : await entryById(conversation, said);
  const found = named === undefined ? "none" : ownInstruction(named);
  return found === "skip" ? "none" : found;
}

/**
 * Find the person's instruction for the newest turn. If that turn has none, an older message
 * must never authorize a write the person just refused or one a recurring routine proposed.
 */
export async function instructionIn(conversation: Transcript): Promise<Instruction | undefined> {
  for await (const entry of newestFirst(conversation)) {
    const found = await instructionOf(conversation, entry);
    if (found !== "skip") {
      return found === "none" ? undefined : found;
    }
  }
  return undefined;
}

const isConversationId = (value: number): value is ConversationId =>
  Number.isSafeInteger(value) && value > 0;

/** Which instruction to keep with a run so its follow-up uses the same one. */
export async function instructionIdFor(harness: Harness, id: string): Promise<number | undefined> {
  const number = Number(id);
  const conversation = isConversationId(number)
    ? await harness.conversation(number, BACKGROUND_CONTEXT)
    : undefined;
  return conversation === undefined ? undefined : (await instructionIn(conversation))?.id;
}
