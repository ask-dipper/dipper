// A message that a failed run never read, as it waits for a turn of its own (floor.ts).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { whenBusyIn } from "./activity.ts";
import type { Conversation, InboxItem } from "@earendil-works/pi-durable";
import type { QueuedMessage } from "@dipper/core/browser";
import { waitedMessage, type LeftInput, type WaitingMessage } from "./docs.ts";
import { MESSAGE_ENTRY, messageDataOf } from "./message-entry.ts";

const dataOf = (entry: LeftInput["entry"]) =>
  entry?.kind === MESSAGE_ENTRY
    ? messageDataOf({ kind: entry.kind, data: entry.data ?? null })
    : undefined;

/** The queued message as one that waits, by the ID its sender knows it by. */
export function leftMessage(
  { id, content, entry }: Exclude<InboxItem, { mode: "write" }>,
  by: string,
  at: string,
): WaitingMessage {
  const submission = String(id);
  return {
    id: dataOf(entry)?.requestId ?? submission,
    by,
    at,
    left: { submission, content, ...(entry === undefined ? {} : { entry }) },
  };
}

/** The ID it is sent again with, since Pi Durable has used up its first one. */
export const againId = ({ submission }: Pick<LeftInput, "submission">): string =>
  `again:${submission}`;

/** Sends it again, once however often this is called. */
export async function submitLeft(conversation: Conversation, left: LeftInput): Promise<void> {
  const { content, entry } = left;
  await conversation.submit(
    {
      type: "input",
      requestId: againId(left),
      content,
      whenBusy: await whenBusyIn(conversation),
      ...(entry === undefined ? {} : { entry }),
    },
    BACKGROUND_CONTEXT,
  );
}

type Words = Pick<QueuedMessage, "text" | "images" | "files">;

function leftWords({ content, entry }: LeftInput): Words | undefined {
  const data = dataOf(entry);
  if (data?.text === undefined || data.sets !== undefined) {
    return undefined;
  }
  const parts = typeof content === "string" ? [] : content;
  const images = parts.filter(({ type }) => type === "image").length;
  return { text: data.text, images, files: data.files ?? [] };
}

/** What people see of a message that waits, or undefined for answers. */
export function wordsOf(waiting: WaitingMessage): Words | undefined {
  const message = waitedMessage(waiting);
  if (message === undefined) {
    return waiting.left === undefined ? undefined : leftWords(waiting.left);
  }
  const { text, images = [], shownFiles = [] } = message;
  return { text, images: images.length, files: shownFiles };
}
