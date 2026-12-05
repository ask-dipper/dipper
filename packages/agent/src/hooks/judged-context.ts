// What the decision model reads of a conversation before a write runs unasked
// (concept/commands.md): the last message the person typed, and the agent's message they were
// answering. Nothing after the person's message counts, so the AI model can't write its own
// permission, and neither do tool results. When the person's last word was something other than
// typed text, such as "Don't allow" on a card, nothing is read and the write asks.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, Cursor, EntryRecord } from "@earendil-works/pi-durable";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import { messageDataOf, type MessageData } from "../conversations/message-entry.ts";
import { messageText } from "../conversations/shown.ts";

/** The person's last typed message, and the agent's last words before it, "" when it had none. */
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

/**
 * Reads the conversation from its newest entry back to the person's last message, then to the
 * agent's words before that. Undefined when that message isn't one they typed: an older message
 * never stands in for it, so a write the person just refused can't run on what they said before.
 */
export async function saidIn(conversation: Conversation): Promise<Said | undefined> {
  let person: string | undefined;
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries(
      { order: "descending" },
      100,
      cursor,
      BACKGROUND_CONTEXT,
    );
    for (const entry of page.items) {
      if (person === undefined) {
        const data = messageDataOf(entry);
        if (data === undefined) {
          continue;
        }
        person = typedIn(data);
        if (person === undefined) {
          return undefined;
        }
        continue;
      }
      const agentBefore = shownIn(entry);
      if (agentBefore !== undefined) {
        return { person, agentBefore };
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return person === undefined ? undefined : { person, agentBefore: "" };
}
