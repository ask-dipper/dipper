// A person's message from before Dipper kept what it sent beside the message (message-entry.ts):
// its files, bar, and words are read back out of what the AI model was sent, and a message of
// answers is found by its text. Only conversations from then go through here.
import type { Message } from "@earendil-works/pi-ai";
import { barFrom } from "../attachments/bar-message.ts";
import { nodeFrom } from "../attachments/node-message.ts";
import { fileFrom } from "../attachments/csv-files.ts";
import { messageText } from "../conversations/shown.ts";
import { withoutNotes } from "../conversations/notes.ts";
import { typedText } from "../conversations/skill-run.ts";
import type { QuestionsState } from "../conversations/docs.ts";
import type { FileRef, HistoryItem, ImageRef } from "../browser.ts";

export type Answered = NonNullable<QuestionsState["answered"]>;

/** The CSV files among the blocks Dipper attached to a person's message, by name and size. */
function filesOf(attached: Message["content"]): FileRef[] {
  if (typeof attached === "string") {
    return [];
  }
  return attached.flatMap((block) => {
    const file = block.type === "text" ? fileFrom(block.text) : undefined;
    return file === undefined ? [] : [file];
  });
}

function legacySelections(content: Message["content"]) {
  const second = typeof content === "string" ? undefined : content[1];
  if (second?.type !== "text") {
    return {};
  }
  const bar = barFrom(second.text);
  const node = nodeFrom(second.text);
  return {
    ...(bar === undefined ? {} : { bar }),
    ...(node === undefined ? {} : { node }),
  };
}

/** A person's message, with references to its images and its files when it has any. */
export function legacyPerson(
  content: Message["content"],
  images: readonly ImageRef[],
  requestId: string | undefined,
): HistoryItem {
  // A typed message has at most one text block, first, and Dipper's attachments follow it. Never
  // treat the person's text as an attachment.
  const typed = typeof content === "string" ? content : content.slice(0, 1);
  const files = typeof content === "string" ? [] : filesOf(content.slice(1));
  const text = withoutNotes(typedText(messageText(typed)));
  return {
    type: "person",
    text,
    ...(requestId === undefined ? {} : { requestId }),
    ...(images.length === 0 ? {} : { images: [...images] }),
    ...(files.length === 0 ? {} : { files }),
    ...legacySelections(content),
  };
}

/**
 * The questions a message answered, when it is the next message of answers not yet placed. They
 * are sent in the order they are kept, so each is looked for after the one before it.
 */
export function legacyAnswers(
  message: Message,
  answered: Answered,
  placed: number,
): HistoryItem | undefined {
  const next = answered[placed];
  if (message.role !== "user" || next?.text !== messageText(message.content)) {
    return undefined;
  }
  return { type: "answers", sets: next.sets };
}
