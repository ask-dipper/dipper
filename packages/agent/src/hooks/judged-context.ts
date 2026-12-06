// What the decision model reads of a conversation before a write runs unasked
// (concept/commands.md): the person's own instruction for the turn, and the agent's message they
// were answering. In a turn the person started, that is the last message they typed. In a turn
// Dipper started, it is the prompt they wrote for the one-off routine that started it, or, after a
// followed run ended, the instruction of the turn that started the run. Nothing after it counts,
// so the AI model can't write its own permission, and neither do tool results. When the person's
// last word was something other than typed text, such as "Don't allow" on a card, or the turn has
// no instruction of theirs, nothing is read and the write asks.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, Cursor, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { followedSaidOf } from "../follow/followed-entry-data.ts";
import { routineTurnOf } from "../routines/routine-entry-data.ts";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import { messageDataOf, type MessageData } from "../conversations/message-entry.ts";
import { messageText } from "../conversations/shown.ts";

/** The person's instruction, and the agent's last words before it, "" when it had none. */
export interface Said {
  readonly person: string;
  readonly agentBefore: string;
}

/** What the person typed in their entry, or undefined when they typed nothing, as in an answer. */
function typedIn(data: MessageData): string | undefined {
  const text = data.answered === undefined ? (data.text ?? "").trim() : "";
  return text === "" ? undefined : text;
}

/** The words the agent showed the person in the entry, or undefined when it showed none. */
function shownIn(entry: EntryRecord): string | undefined {
  const texts = (entry.model ?? []).flatMap((message) =>
    message.role === "assistant" ? [stripRoutineSummary(messageText(message.content)).trim()] : [],
  );
  const text = texts.filter((each) => each !== "").join("\n");
  return text === "" ? undefined : text;
}

/** What is read of a conversation: its entries. */
type Entries = Pick<Conversation, "entries">;

const isEntryId = (value: number): value is EntryId => Number.isSafeInteger(value) && value > 0;

/** The conversation's entries, newest first, from `newest` back when it is given. */
async function* newestFirst(conversation: Entries, newest?: EntryId): AsyncGenerator<EntryRecord> {
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries(
      { order: "descending", ...(newest === undefined ? {} : { maxEntryId: newest }) },
      100,
      cursor,
      BACKGROUND_CONTEXT,
    );
    yield* page.items;
    cursor = page.next;
  } while (cursor !== undefined);
}

/**
 * What an entry says of the turn it starts: "skip" when it starts none, the entry itself when it
 * holds the person's instruction, a message they typed or a one-off routine's run, and "none" when
 * the turn has no instruction of theirs, as after an answer on a card or in a recurring routine.
 */
function ownInstruction(entry: EntryRecord): EntryRecord | "none" | "skip" {
  const data = messageDataOf(entry);
  if (data !== undefined) {
    return typedIn(data) === undefined ? "none" : entry;
  }
  const prompt = routineTurnOf(entry);
  if (prompt === undefined) {
    return "skip";
  }
  return prompt === null ? "none" : entry;
}

/** As ownInstruction, but a followed run's note stands for the instruction it names, if any. */
async function instructionOf(
  conversation: Entries,
  entry: EntryRecord,
): Promise<EntryRecord | "none" | "skip"> {
  const said = followedSaidOf(entry);
  if (said === undefined) {
    return ownInstruction(entry);
  }
  if (said === null || !isEntryId(said)) {
    return "none";
  }
  const page = await conversation.entries(
    { minEntryId: said, maxEntryId: said },
    1,
    undefined,
    BACKGROUND_CONTEXT,
  );
  const named = page.items[0];
  const found = named === undefined ? "none" : ownInstruction(named);
  return found === "skip" ? "none" : found;
}

/**
 * The entry holding the person's instruction for the conversation's newest turn: their last typed
 * message, a one-off routine's run, or what a followed run's note names. Undefined when the turn
 * has none: an older message never stands in for it, so a write the person just refused, or one a
 * routine or a run's end leads to, can't run on what they said before.
 */
export async function instructionIn(conversation: Entries): Promise<EntryRecord | undefined> {
  for await (const entry of newestFirst(conversation)) {
    const found = await instructionOf(conversation, entry);
    if (found !== "skip") {
      return found === "none" ? undefined : found;
    }
  }
  return undefined;
}

/** The agent's last words before the entry, "" when it had none. */
async function agentBefore(conversation: Entries, id: EntryId): Promise<string> {
  for await (const entry of newestFirst(conversation, id)) {
    const shown = entry.id === id ? undefined : shownIn(entry);
    if (shown !== undefined) {
      return shown;
    }
  }
  return "";
}

/**
 * The person's instruction for the conversation's newest turn, and the agent's words before it.
 * A one-off routine's prompt was written on its own, so no agent words go with it.
 */
export async function saidIn(conversation: Entries): Promise<Said | undefined> {
  const entry = await instructionIn(conversation);
  if (entry === undefined) {
    return undefined;
  }
  const prompt = routineTurnOf(entry);
  if (typeof prompt === "string") {
    return { person: prompt, agentBefore: "" };
  }
  const data = messageDataOf(entry);
  const person = data === undefined ? undefined : typedIn(data);
  return person === undefined
    ? undefined
    : { person, agentBefore: await agentBefore(conversation, entry.id) };
}
