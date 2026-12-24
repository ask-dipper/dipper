// Which instruction started a turn (concept/commands.md). Followed runs keep the entry ID.
// The decision model reads the same instruction, with the preceding words for typed messages.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type {
  Conversation,
  ConversationId,
  EntryId,
  EntryRecord,
  Harness,
} from "@earendil-works/pi-durable";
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

/** Whether the entry started a turn of Dipper's own: a followed run that ended, or a routine. */
const startedByDipper = (entry: EntryRecord): boolean =>
  followedSaidOf(entry) !== undefined || routineTurnOf(entry) !== undefined;

/**
 * Whether reading back ends at the entry: an answer on a card, a message without typed text, or a
 * turn Dipper started. Nothing older than it may count toward what the person asked for.
 */
export const endsReadingBack = (entry: EntryRecord): boolean => olderTyped(entry) === "stop";

/** The typed message an older entry holds, "stop" where the run of typed messages ends. */
function olderTyped(entry: EntryRecord): Instruction | "stop" | "skip" {
  if (startedByDipper(entry)) {
    return "stop";
  }
  const own = ownInstruction(entry);
  return own === "none" ? "stop" : own;
}

/**
 * The person's instruction for the newest turn, then the typed messages directly before it,
 * newest first and `most` at most. None when the newest turn has no instruction: an older message
 * must never authorize a write the person just refused or one a recurring routine proposed. The
 * older ones stop at an answer on a card, a message without typed text, or a turn Dipper started,
 * so they never reach back past a refusal. A turn Dipper started has its one instruction only.
 */
export async function instructionsIn(
  conversation: Transcript,
  most: number,
): Promise<readonly Instruction[]> {
  const newest = await newestInstruction(conversation);
  if (newest === undefined) {
    return [];
  }
  const found = [newest.instruction];
  if (newest.byDipper) {
    return found;
  }
  for await (const entry of newestFirst(conversation, newest.instruction.id)) {
    const older = entry.id === newest.instruction.id ? "skip" : olderTyped(entry);
    if (older === "stop" || found.length >= most) {
      break;
    }
    if (older !== "skip") {
      found.push(older);
    }
  }
  return found;
}

/** The instruction that started the newest turn, and whether Dipper started that turn. */
async function newestInstruction(
  conversation: Transcript,
): Promise<{ readonly instruction: Instruction; readonly byDipper: boolean } | undefined> {
  for await (const entry of newestFirst(conversation)) {
    const found = await instructionOf(conversation, entry);
    if (found !== "skip") {
      return found === "none"
        ? undefined
        : { instruction: found, byDipper: startedByDipper(entry) };
    }
  }
  return undefined;
}

/** The person's instruction for the newest turn, if it has one. */
async function instructionIn(conversation: Transcript): Promise<Instruction | undefined> {
  return (await instructionsIn(conversation, 1))[0];
}

const isConversationId = (value: number): value is ConversationId =>
  Number.isSafeInteger(value) && value > 0;

/** The conversation a command's origin names, if there is one. */
export async function conversationNamed(
  harness: Harness,
  id: string | undefined,
): Promise<Conversation | undefined> {
  const number = Number(id);
  return isConversationId(number) ? harness.conversation(number, BACKGROUND_CONTEXT) : undefined;
}

/** Which instruction to keep with a run so its follow-up uses the same one. */
export async function instructionIdFor(harness: Harness, id: string): Promise<number | undefined> {
  const conversation = await conversationNamed(harness, id);
  return conversation === undefined ? undefined : (await instructionIn(conversation))?.id;
}
