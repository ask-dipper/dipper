// The context the decision model reads before a write can run unasked (concept/commands.md).
// Only the person's own instructions and what the agent showed before each count. Later messages
// and tool results cannot give the agent permission.
import type { EntryRecord } from "@earendil-works/pi-durable";
import type { Transcript } from "../content/transcript.ts";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import {
  newestInstruction,
  type Instruction,
  type Turn,
} from "../conversations/turn-instruction.ts";
import { messageText } from "../content/blocks.ts";

/**
 * Something the person typed or picked, and the agent's last words before it, "" when it had none.
 * For answers they picked, those words end with the questions, and never hold an option they left.
 */
interface Exchanged {
  readonly person: string;
  readonly agentBefore: string;
  readonly picked?: true;
}

/** The person's instruction for the turn, with the typed messages directly before it, oldest first. */
export interface Said extends Exchanged {
  readonly earlier?: readonly Exchanged[];
}

/** The most typed messages the decision model reads, the newest among them. */
const MOST_MESSAGES = 8;

/** The most characters of each of an earlier message and the agent's words before it. */
const MOST_EARLIER_CHARACTERS = 4000;

/** The most characters of every message read and the agent's words before each, together. */
const MOST_CHARACTERS_TOGETHER = 16_000;

/** The words the agent showed the person in the entry, or undefined when it showed none. */
function shownIn(entry: EntryRecord): string | undefined {
  const texts = (entry.model ?? []).flatMap((message) =>
    message.role === "assistant" ? [stripRoutineSummary(messageText(message.content)).trim()] : [],
  );
  const text = texts.filter((each) => each !== "").join("\n");
  return text === "" ? undefined : text;
}

/** The person's words, with the agent's before them and any questions they answer. */
function exchanged({ text, asked }: Instruction, shown: string): Exchanged {
  return asked === undefined
    ? { person: text, agentBefore: shown }
    : { person: text, agentBefore: shown === "" ? asked : `${shown}\n\n${asked}`, picked: true };
}

/** Consecutive messages point at the same agent words. Pair them as we reach those words. */
async function* exchanges({ instruction, byDipper, earlier }: Turn): AsyncGenerator<Exchanged> {
  const waiting = [instruction];
  let remaining = byDipper ? 1 : MOST_MESSAGES;
  for await (const { entry, instruction: older } of earlier) {
    const agentBefore = waiting.length === 0 ? undefined : shownIn(entry);
    if (agentBefore !== undefined) {
      for (const each of waiting) {
        yield exchanged(each, agentBefore);
      }
      remaining -= waiting.length;
      if (remaining === 0) {
        return;
      }
      waiting.length = 0;
    }
    if (older !== undefined && waiting.length < remaining) {
      waiting.push(older);
    }
  }
  for (const each of waiting) {
    yield exchanged(each, "");
  }
}

/**
 * What Auto reads (concept/commands.md): the person's instruction for the newest
 * turn, with the messages and picked answers directly before it and the agent's words before each. A message is
 * read whole or not at all: the earlier ones end at the first that is too long, or that would take
 * them all past the most characters together. Where the person typed twice with nothing from the
 * agent between, both carry its words, since each may point at them. A turn Dipper started has its
 * one instruction, which for a followed run is the one its note names.
 */
export async function saidIn(conversation: Transcript): Promise<Said | undefined> {
  const turn = await newestInstruction(conversation);
  if (turn === undefined) {
    return undefined;
  }
  if (turn.instruction.kind === "routine") {
    return { person: turn.instruction.text, agentBefore: "", earlier: [] };
  }
  const messages: Exchanged[] = [];
  let size = 0;
  for await (const pair of exchanges(turn)) {
    size += pair.person.length + pair.agentBefore.length;
    const fits = Math.max(pair.person.length, pair.agentBefore.length) <= MOST_EARLIER_CHARACTERS;
    if (messages.length > 0 && (!fits || size > MOST_CHARACTERS_TOGETHER)) {
      break;
    }
    messages.push(pair);
  }
  const [newest, ...older] = messages;
  return newest === undefined ? undefined : { ...newest, earlier: older.toReversed() };
}
