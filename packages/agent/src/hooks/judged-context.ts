// The context the decision model reads before a write can run unasked (concept/commands.md).
// Only the person's own instruction and what the agent showed before it count. Later messages
// and tool results cannot give the agent permission.
import type { EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { newestFirst, type Transcript } from "../content/transcript.ts";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import { instructionIn } from "../conversations/turn-instruction.ts";
import { messageText } from "../content/blocks.ts";

/** The person's instruction, and the agent's last words before it, "" when it had none. */
export interface Said {
  readonly person: string;
  readonly agentBefore: string;
}

/** The words the agent showed the person in the entry, or undefined when it showed none. */
function shownIn(entry: EntryRecord): string | undefined {
  const texts = (entry.model ?? []).flatMap((message) =>
    message.role === "assistant" ? [stripRoutineSummary(messageText(message.content)).trim()] : [],
  );
  const text = texts.filter((each) => each !== "").join("\n");
  return text === "" ? undefined : text;
}

/** The agent's last words before the entry, "" when it had none. */
async function agentBefore(conversation: Transcript, id: EntryId): Promise<string> {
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
export async function saidIn(conversation: Transcript): Promise<Said | undefined> {
  const instruction = await instructionIn(conversation);
  if (instruction === undefined) {
    return undefined;
  }
  return {
    person: instruction.text,
    agentBefore:
      instruction.kind === "routine" ? "" : await agentBefore(conversation, instruction.id),
  };
}
