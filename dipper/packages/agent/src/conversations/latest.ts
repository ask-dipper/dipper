// Read once when the run ends. Listing unread replies never scans old transcripts.
import type { Message } from "@earendil-works/pi-ai";
import { CompactionEntry, type Conversation } from "@earendil-works/pi-durable";
import { messageText } from "../content/blocks.ts";
import { newestFirst } from "../content/transcript.ts";

/**
 * The last message of the conversation itself. Pi may summarize a long one once its last reply is
 * done, and that summary, which comes after the reply, isn't something anyone said.
 */
export async function lastModelMessage(conversation: Conversation): Promise<Message | undefined> {
  for await (const entry of newestFirst(conversation)) {
    const msg = entry.kind === CompactionEntry.kind ? undefined : entry.model?.at(-1);
    if (msg !== undefined) {
      return msg;
    }
  }
  return undefined;
}

export async function finishedReply(conversation: Conversation): Promise<string | undefined> {
  const last = await lastModelMessage(conversation);
  if (last?.role !== "assistant" || last.stopReason !== "stop") {
    return undefined;
  }
  return messageText(last.content);
}
