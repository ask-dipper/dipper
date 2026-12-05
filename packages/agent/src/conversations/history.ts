// A conversation's history as the chat draws it, and what each tool call shows: the command it ran,
// never its arguments or result, which may hold customer details. The results the chat uses are the
// exception: an Analysis result, an answer the agent showed with answer.show, a query's rows, and a
// screenshot the agent took, by reference.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import {
  UsageDoc,
  type Conversation,
  type Cursor,
  type EntryRecord,
  type Harness,
} from "@earendil-works/pi-durable";
import { followedOf } from "../follow/followed-entry.ts";
import { routineInfoOf, routineOutcomeOf } from "../routines/routine-entry.ts";
import { stripRoutineSummary } from "../routines/routine-summary.ts";
import { imageRefs } from "../attachments/images.ts";
import { phraseOf, type SettledPhrase } from "../phrases/phrases.ts";
import { calledOf } from "./called.ts";
import { messageText, phraseShown, shownOf, textBlocks, type Called } from "./shown.ts";
import type { HistoryItem, ImageRef } from "../browser.ts";
import { legacyAnswers, legacyPerson, type Answered } from "./legacy-message.ts";
import { messageDataOf, type MessageData } from "./message-entry.ts";
import type { QuestionsState } from "./docs.ts";
import { combine, NONE, totalsOf } from "../usage/spending.ts";
import type { UsageTotals } from "../types.ts";

const context = BACKGROUND_CONTEXT;

/** A tool call's result, with what the chat shows of it, and the screenshot it took if any. */
function resultItem(
  message: Extract<Message, { role: "toolResult" }>,
  sources: Map<string, Called>,
  image: ImageRef | undefined,
): HistoryItem {
  if (message.isError) {
    return { type: "tool_result", callId: message.toolCallId, ok: false };
  }
  return {
    type: "tool_result",
    callId: message.toolCallId,
    ok: true,
    ...shownOf(sources.get(message.toolCallId) ?? { tool: "" }, textBlocks(message.content)),
    ...(image === undefined ? {} : { image }),
  };
}

/** What one transcript message adds to the history. `images` are the message's own. */
function historyOf(
  message: Message,
  sources: Map<string, Called>,
  images: readonly ImageRef[],
  requestId: string | undefined,
): HistoryItem[] {
  switch (message.role) {
    case "user":
      return [legacyPerson(message.content, images, requestId)];
    case "assistant": {
      const text = stripRoutineSummary(messageText(message.content));
      const calls = message.content.flatMap((block) => {
        if (block.type !== "toolCall") {
          return [];
        }
        const called = calledOf(block);
        sources.set(block.id, called);
        return [{ type: "tool" as const, callId: block.id, tool: called.tool }];
      });
      return [...(text === "" ? [] : [{ type: "agent" as const, text }]), ...calls];
    }
    case "toolResult":
      return [resultItem(message, sources, images[0])];
    case "system":
      return [];
  }
}

/**
 * What the chat draws after the person's message for a phrase Dipper settled itself
 * (concept/agent-runtime.md#phrases): the step and the reply, as for the AI model's.
 */
function phraseItems({ callId, command, reply, blocks }: SettledPhrase): HistoryItem[] {
  return [
    { type: "tool", callId, tool: command },
    { type: "tool_result", callId, ok: true, ...phraseShown({ command, blocks }) },
    { type: "agent", text: reply },
  ];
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
  if (data.answered !== undefined) {
    const set = answered[data.answered];
    return set === undefined ? undefined : { type: "answers", sets: set.sets };
  }
  const { requestId, text = "", files = [], bar, node } = data;
  return {
    type: "person",
    text,
    ...(requestId === undefined ? {} : { requestId }),
    ...(images.length === 0 ? {} : { images: [...images] }),
    ...(files.length === 0 ? {} : { files }),
    ...(bar === undefined ? {} : { bar }),
    ...(node === undefined ? {} : { node }),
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
  conversation: Conversation,
  { answered = [], unasked = [] }: Kept = {},
): Promise<HistoryItem[]> {
  const reading: Reading = {
    items: [],
    sources: new Map(),
    routineIndex: new Map(),
    answered,
    unasked: new Map(unasked.map(({ callId, line }) => [callId, line])),
    placed: 0,
  };
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries({ order: "ascending" }, 200, cursor, context);
    for (const entry of page.items) {
      readEntry(entry, reading);
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return reading.items;
}

/** The history read so far, and how many messages of answers found by their text it placed. */
interface Reading {
  readonly items: HistoryItem[];
  readonly sources: Map<string, Called>;
  readonly routineIndex: Map<string, number>;
  readonly answered: Answered;
  /** By call ID: what the chat says of a write Dipper let run without asking. */
  readonly unasked: ReadonlyMap<string, string>;
  placed: number;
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
    reading.items[index] = { ...existing, text: outcome.line, quiet: true };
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
    text: info.text,
    ...(info.ran && info.at !== undefined ? { at: info.at } : {}),
  });
  return true;
}

function readModelEntry(entry: EntryRecord, reading: Reading): void {
  // How many of the entry's images earlier messages hold, which an image's reference counts.
  let before = 0;
  const data = messageDataOf(entry);
  for (const message of entry.model ?? []) {
    const images = imageRefs(String(entry.id), message, before);
    before += images.length;
    const kept =
      data === undefined || message.role !== "user"
        ? undefined
        : keptItem(data, images, reading.answered);
    if (kept === undefined) {
      readLegacy(message, images, requestIdOf(entry), reading);
    } else {
      // Older messages of answers are looked for after this one.
      reading.placed = data?.answered === undefined ? reading.placed : data.answered + 1;
      reading.items.push(kept);
    }
  }
}

/** Adds what one transcript entry shows to the history. */
function readEntry(entry: EntryRecord, reading: Reading): void {
  const followed = followedOf(entry);
  if (followed !== undefined) {
    reading.items.push({ type: "dipper", text: followed });
    return;
  }
  if (readRoutineEntry(entry, reading)) {
    return;
  }
  readModelEntry(entry, reading);
  const phrase = phraseOf(entry);
  reading.items.push(...(phrase === undefined ? [] : phraseItems(phrase)));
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
  requestId: string | undefined,
  reading: Reading,
): void {
  const answers = legacyAnswers(message, reading.answered, reading.placed);
  reading.placed += answers === undefined ? 0 : 1;
  const items =
    answers === undefined ? historyOf(message, reading.sources, images, requestId) : [answers];
  reading.items.push(...items.map((item) => marked(item, reading)));
}

/** The conversation's AI model and tool use so far, from Pi Durable's pi.usage document. */
export async function usageOf(harness: Harness, conversation: Conversation): Promise<UsageTotals> {
  const usage = await harness.snapshot(UsageDoc, conversation.id, context);
  if (usage === undefined) {
    return NONE;
  }
  return [...Object.values(usage.models), ...Object.values(usage.tools)].reduce(
    (total, bucket) => combine(total, totalsOf(bucket), 1),
    NONE,
  );
}
