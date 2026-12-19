// The context the decision model reads before a write can run unasked (concept/commands.md).
// Only the person's own instructions and what the agent showed before each count. Later messages
// and tool results cannot give the agent permission.
import type { EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { newestFirst, type Transcript } from "../content/transcript.ts";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import { endsReadingBack, instructionsIn } from "../conversations/turn-instruction.ts";
import { messageText } from "../content/blocks.ts";

/** Something the person typed, and the agent's last words before it, "" when it had none. */
interface Exchanged {
  readonly person: string;
  readonly agentBefore: string;
}

/** The person's instruction for the turn, with the typed messages directly before it, oldest first. */
export interface Said extends Exchanged {
  readonly earlier?: readonly Exchanged[];
}

/** The most typed messages the decision model reads, the newest among them. */
export const MOST_MESSAGES = 8;

/** The most characters of each of an earlier message and the agent's words before it. */
export const MOST_EARLIER_CHARACTERS = 4000;

/** The most characters of every message read and the agent's words before each, together. */
export const MOST_CHARACTERS_TOGETHER = 16_000;

/** The words the agent showed the person in the entry, or undefined when it showed none. */
function shownIn(entry: EntryRecord): string | undefined {
  const texts = (entry.model ?? []).flatMap((message) =>
    message.role === "assistant" ? [stripRoutineSummary(messageText(message.content)).trim()] : [],
  );
  const text = texts.filter((each) => each !== "").join("\n");
  return text === "" ? undefined : text;
}

/**
 * The agent's last words before the entry, "" when it had none. It never reads back past an answer
 * on a card or a turn Dipper started, so words from before a refusal don't return with a later
 * message.
 */
async function agentBefore(conversation: Transcript, id: EntryId): Promise<string> {
  for await (const entry of newestFirst(conversation, id)) {
    if (entry.id === id) {
      continue;
    }
    const text = shownIn(entry);
    if (text !== undefined || endsReadingBack(entry)) {
      return text ?? "";
    }
  }
  return "";
}

/**
 * What Auto reads (concept/commands.md): the person's instruction for the newest
 * turn, with the typed messages directly before it and the agent's words before each. A message is
 * read whole or not at all: the earlier ones end at the first that is too long, or that would take
 * them all past the most characters together. Where the person typed twice with nothing from the
 * agent between, both carry its words, since each may point at them. A turn Dipper started has its
 * one instruction, which for a followed run is the one its note names.
 */
export async function saidIn(conversation: Transcript): Promise<Said | undefined> {
  const [newest, ...older] = await instructionsIn(conversation, MOST_MESSAGES);
  if (newest === undefined) {
    return undefined;
  }
  // A one-off routine's prompt was written on its own, so no agent words go with it.
  const said = {
    person: newest.text,
    agentBefore: newest.kind === "routine" ? "" : await agentBefore(conversation, newest.id),
  };
  // Newest first.
  const earlier: Exchanged[] = [];
  let size = said.person.length + said.agentBefore.length;
  for (const { id, text } of older) {
    const before = await agentBefore(conversation, id);
    size += text.length + before.length;
    const fits = Math.max(text.length, before.length) <= MOST_EARLIER_CHARACTERS;
    if (!fits || size > MOST_CHARACTERS_TOGETHER) {
      break;
    }
    earlier.push({ person: text, agentBefore: before });
  }
  return { ...said, earlier: earlier.toReversed() };
}
