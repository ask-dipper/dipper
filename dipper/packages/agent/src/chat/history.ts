// A conversation's history as the chat draws it, and what each tool call shows: the command it ran,
// never its arguments or result, which may hold customer details. The results the chat uses are the
// exception: a function's result, an answer the agent showed with answer.show, a query's rows, and a
// screenshot the agent took, by reference.
import type { Message } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { NOTICE, ThreadNotice } from "../conversations/notice.ts";
import { readTranscript, type Transcript } from "../content/transcript.ts";
import { followedOf } from "../follow/followed-entry.ts";
import { routineInfoOf, routineOutcomeOf } from "../routines/routine-entry.ts";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import { imageRefs } from "../attachments/images.ts";
import { calledOf, namesOf } from "./called.ts";
import { messageText, textBlocks } from "../content/blocks.ts";
import { shownAfter, type Called } from "../conversations/shown.ts";
import type { HistoryItem, ImageRef } from "../browser.ts";
import { legacyAnswers, legacyPerson, type Answered } from "./legacy-message.ts";
import { messageDataOf, type MessageData } from "../conversations/message-entry.ts";
import { Value } from "typebox/value";
import { Unasked, type QuestionsState } from "../conversations/docs.ts";

/** A tool call's result, with what the chat shows of it, and the pictures it took if any. */
function resultItem(
  message: Extract<Message, { role: "toolResult" }>,
  sources: Map<string, Called>,
  images: readonly ImageRef[],
): HistoryItem {
  const ok = !message.isError;
  const called = sources.get(message.toolCallId) ?? { tool: "" };
  return {
    type: "tool_result",
    callId: message.toolCallId,
    ok,
    ...shownAfter(called, {
      ok,
      blocks: textBlocks(message.content),
      details: message.details,
      images,
    }),
  };
}

/** What one transcript message adds to the history. `images` are the message's own. */
function historyOf(
  message: Message,
  sources: Map<string, Called>,
  images: readonly ImageRef[],
  ids: { readonly entryId: string; readonly requestId: string | undefined },
): HistoryItem[] {
  switch (message.role) {
    case "user":
      return [typedItem(legacyPerson(message.content, ids.requestId), images)];
    case "assistant": {
      // Failed attempts can include partial text and tool calls that never ran.
      if (message.stopReason === "error") {
        return [];
      }
      const text = stripRoutineSummary(messageText(message.content));
      const calls = message.content.flatMap((block) => {
        // Stop commits the partial reply, but its pending tools were never dispatched.
        if (block.type !== "toolCall" || message.stopReason === "aborted") {
          return [];
        }
        const called = calledOf(block);
        sources.set(block.id, called);
        return [{ type: "tool" as const, callId: block.id, ...namesOf(called) }];
      });
      return [
        ...(text === "" ? [] : [{ type: "agent" as const, text, entryId: ids.entryId }]),
        ...calls,
      ];
    }
    case "toolResult":
      return [resultItem(message, sources, images)];
    case "system":
      return [];
  }
}

/**
 * What the chat draws for a person's message Dipper kept the details of: their words, files, and
 * bar, or for a message of answers, the questions with the choices made.
 */
function keptItem(
  data: MessageData,
  images: readonly ImageRef[],
  answered: Answered,
): HistoryItem | undefined {
  if (data.sets !== undefined) {
    return { type: "answers", sets: data.sets };
  }
  if (data.answered !== undefined) {
    const set = answered[data.answered];
    return set === undefined ? undefined : { type: "answers", sets: set.sets };
  }
  return typedItem(data, images);
}

function typedItem(data: MessageData, images: readonly ImageRef[]): HistoryItem {
  const { requestId, text = "", files = [], bar, node, appError } = data;
  return {
    type: "person",
    text,
    ...(requestId === undefined ? {} : { requestId }),
    ...(images.length === 0 ? {} : { images: [...images] }),
    ...(files.length === 0 ? {} : { files }),
    ...(bar === undefined ? {} : { bar }),
    ...(node === undefined ? {} : { node }),
    ...(appError === undefined ? {} : { appError }),
  };
}

/** The send ID stored alongside a person's message, not in its model input. */
function requestIdOf({ data }: EntryRecord): string | undefined {
  if (
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    typeof data["requestId"] === "string"
  ) {
    return data["requestId"];
  }
  return undefined;
}

/** What the conversation's questions document keeps for its history. */
type Kept = Partial<Pick<QuestionsState, "answered" | "unasked">>;

/**
 * Every message of the conversation, oldest first, as history. The step of a write Dipper let
 * run without asking says so. A message of answers shows as the
 * questions with the choices made.
 */
export async function historyFor(
  conversation: Transcript,
  { answered = [], unasked = [] }: Kept = {},
  /** The conversation's owner, by personKey. */
  owner?: string,
): Promise<HistoryItem[]> {
  const reading: Reading = {
    items: [],
    sources: new Map(),
    routineIndex: new Map(),
    answered,
    unasked: new Map(unasked.map(({ callId, line }) => [callId, line])),
    placed: 0,
    owner,
  };
  await readTranscript(conversation, (entry) => {
    if (entry.kind === "dipper.unasked") {
      const data = entry.data;
      if (Value.Check(Unasked, data)) {
        reading.unasked.set(data.callId, data.line);
      }
      return;
    }
    readEntry(entry, reading);
  });
  return reading.items.map((item) => marked(item, reading));
}

/** The history read so far, and how many messages of answers found by their text it placed. */
interface Reading {
  readonly items: HistoryItem[];
  readonly sources: Map<string, Called>;
  readonly routineIndex: Map<string, number>;
  readonly answered: Answered;
  /** By call ID: what the chat says of a write Dipper let run without asking. */
  readonly unasked: Map<string, string>;
  placed: number;
  readonly owner: string | undefined;
}

function applyRoutineOutcome(entry: EntryRecord, reading: Reading): boolean {
  const outcome = routineOutcomeOf(entry);
  if (outcome === undefined) {
    return false;
  }
  if (!outcome.quiet) {
    return true;
  }
  const index = reading.routineIndex.get(outcome.requestId);
  const existing = index === undefined ? undefined : reading.items[index];
  if (index !== undefined && existing?.type === "dipper") {
    reading.items[index] = {
      ...existing,
      text: existing.inbox !== undefined ? `${existing.text} · Quiet` : outcome.line,
      quiet: true,
    };
  }
  return true;
}

function readRoutineEntry(entry: EntryRecord, reading: Reading): boolean {
  const info = routineInfoOf(entry);
  if (info === undefined) {
    return applyRoutineOutcome(entry, reading);
  }
  if (info.requestId !== undefined) {
    reading.routineIndex.set(info.requestId, reading.items.length);
  }
  reading.items.push({
    type: "dipper",
    text: info.line,
    ...(info.inbox !== undefined ? { inbox: info.inbox, message: info.message } : {}),
    ...(info.ran || info.inbox !== undefined ? { at: info.at } : {}),
  });
  return true;
}

/**
 * What a coworker wrote or answered, as Dipper's own line that names them: it is never the owner's
 * words. Only in a chat that was shared, from before shared chats were removed.
 */
function coworkerItem(
  { by, sets, answered, text = "" }: MessageData,
  { owner }: Reading,
): HistoryItem | undefined {
  if (owner === undefined || by === undefined || by === owner) {
    return undefined;
  }
  if (sets !== undefined || answered !== undefined) {
    return { type: "dipper", text: `${by} answered Dipper’s questions.` };
  }
  const words = text === "" ? `${by} sent a file or an image.` : `${by} wrote: ${text}`;
  return { type: "dipper", text: words };
}

function readModelEntry(entry: EntryRecord, reading: Reading): void {
  // How many of the entry's images earlier messages hold, which an image's reference counts.
  let before = 0;
  const data = messageDataOf(entry);
  const coworker = data && coworkerItem(data, reading);
  if (coworker !== undefined) {
    reading.items.push(coworker);
    return;
  }
  for (const message of entry.model ?? []) {
    const images = imageRefs(String(entry.id), message, before);
    before += images.length;
    const kept =
      data === undefined || message.role !== "user"
        ? undefined
        : keptItem(data, images, reading.answered);
    if (kept === undefined) {
      readLegacy(message, images, entry, reading);
    } else {
      // Older messages of answers are looked for after this one.
      reading.placed = data?.answered === undefined ? reading.placed : data.answered + 1;
      reading.items.push(kept);
    }
  }
}

/** Adds what one transcript entry shows to the history. */
function readEntry(entry: EntryRecord, reading: Reading): void {
  if (entry.kind === NOTICE) {
    if (typeof entry.data === "string") {
      reading.items.push({ type: "dipper", text: entry.data });
    } else if (Value.Check(ThreadNotice, entry.data)) {
      const { text, inbox, message } = entry.data;
      reading.items.push({
        type: "dipper",
        text,
        inbox,
        ...(message !== undefined ? { message } : {}),
      });
    }
    return;
  }
  const followed = followedOf(entry);
  if (followed !== undefined) {
    reading.items.push({ type: "dipper", ...followed });
    return;
  }
  if (readRoutineEntry(entry, reading)) {
    return;
  }
  readModelEntry(entry, reading);
}

/** The item, saying so when it is the step of a write Dipper let run without asking. */
function marked(item: HistoryItem, { unasked }: Reading): HistoryItem {
  const line = item.type === "tool" ? unasked.get(item.callId) : undefined;
  return item.type !== "tool" || line === undefined ? item : { ...item, unasked: line };
}

/** Adds a message Dipper kept no details of, finding a message of answers by its text. */
function readLegacy(
  message: Message,
  images: readonly ImageRef[],
  entry: EntryRecord,
  reading: Reading,
): void {
  const answers = legacyAnswers(message, reading.answered, reading.placed);
  reading.placed += answers === undefined ? 0 : 1;
  const items =
    answers === undefined
      ? historyOf(message, reading.sources, images, {
          entryId: String(entry.id),
          requestId: requestIdOf(entry),
        })
      : [answers];
  reading.items.push(...items);
}
