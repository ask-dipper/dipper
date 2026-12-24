// Read once when the run ends. Listing unread replies never scans old transcripts.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import type { Conversation } from "@earendil-works/pi-durable";
import { messageText } from "../content/blocks.ts";

export async function lastAssistantMessage(
  conversation: Conversation,
): Promise<Message | undefined> {
  const page = await conversation.entries(
    { order: "descending" },
    10,
    undefined,
    BACKGROUND_CONTEXT,
  );
  for (const entry of page.items) {
    const msg = entry.model?.at(-1);
    if (msg !== undefined) {
      return msg;
    }
  }
  return undefined;
}

export async function finishedReply(conversation: Conversation): Promise<string | undefined> {
  const last = await lastAssistantMessage(conversation);
  if (last?.role !== "assistant" || last.stopReason !== "stop") {
    return undefined;
  }
  return messageText(last.content);
}
