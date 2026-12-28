// Which instruction started a turn (concept/commands.md). Followed runs keep the entry ID.
// The decision model reads the same instruction, with the preceding words for typed messages.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, EntryId, EntryRecord, Harness } from "@earendil-works/pi-durable";
import { entryById, newestFirst, type Transcript } from "../content/transcript.ts";
import { followedSaidOf } from "./followed-entry-data.ts";
import { routineTurnOf } from "./routine-entry-data.ts";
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
 * The earlier entries that can supply the agent's preceding words, and any typed messages
 * among them. Stop at an answer on a card, a blank message or a turn Dipper started.
 */
async function* earlierEntries(entries: AsyncIterable<EntryRecord>, id: EntryId) {
  for await (const entry of entries) {
    // A followed run starts a new walk at the named instruction, inclusive.
    if (entry.id === id) {
      continue;
    }
    const older = startedByDipper(entry) ? "none" : ownInstruction(entry);
    yield { entry, text: typeof older === "string" ? undefined : older.text };
    if (older === "none") {
      return;
    }
  }
}

export interface Turn {
  readonly instruction: Instruction;
  readonly byDipper: boolean;
  readonly earlier: ReturnType<typeof earlierEntries>;
}

/** Leave the walk positioned just before the instruction. Only a followed run needs to jump. */
export async function newestInstruction(conversation: Transcript): Promise<Turn | undefined> {
  const entries = newestFirst(conversation);
  for (let next = await entries.next(); next.done !== true; next = await entries.next()) {
    const entry = next.value;
    const instruction = await instructionOf(conversation, entry);
    if (instruction === "none") {
      return undefined;
    }
    if (instruction !== "skip") {
      const before =
        instruction.id === entry.id ? entries : newestFirst(conversation, instruction.id);
      return {
        instruction,
        byDipper: startedByDipper(entry),
        earlier: earlierEntries(before, instruction.id),
      };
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
  return conversation === undefined
    ? undefined
    : (await newestInstruction(conversation))?.instruction.id;
}
