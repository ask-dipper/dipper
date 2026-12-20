// The answer's text as a chat client receives it. Pi Durable commits streamed text at intervals, as
// deltas, whole blocks, or the whole message, and a watch can begin mid-answer or fall behind and
// get a fresh snapshot instead of its missed events. So every update rebuilds the answer so far and
// sends what the client lacks: an append when it continues what was sent, or a replacement.
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type {
  AgentEvent as PiEvent,
  EntryRecord,
  MessageChange,
  SnapshotEvent,
} from "@earendil-works/pi-durable";
import type { AgentEvent } from "../types.ts";
import { stripRoutineSummary, stripStreamingRoutineSummary } from "../routines/routine-summary.ts";

/** The answer being streamed: the text of each content block, and the text sent so far. */
export interface Streamed {
  blocks: string[];
  sent: string;
  saved?: string | undefined;
}

/** Each block's text, "" for a block that isn't text, so positions match `contentIndex`. */
function textByIndex(content: AssistantMessage["content"]): string[] {
  return content.map((block) => (block.type === "text" ? block.text : ""));
}

/** Pi can send an entire failed attempt as a message start and end in the retry batch. */
function answerBlocks(message: Message | undefined): string[] {
  return message?.role === "assistant" && message.stopReason !== "error"
    ? textByIndex(message.content)
    : [];
}

function answerText(entry: EntryRecord | undefined): string {
  return stripRoutineSummary(answerBlocks(entry?.model?.[0]).join(""));
}

/** Applies one change to the answer's blocks. Only text blocks count. */
function applyChange(blocks: string[], change: MessageChange): void {
  if (change.type === "text_delta") {
    blocks[change.contentIndex] = (blocks[change.contentIndex] ?? "") + change.delta;
  } else if (change.type === "text_start" || change.type === "block") {
    blocks[change.contentIndex] = change.block.type === "text" ? change.block.text : "";
  } else if (change.type === "message") {
    blocks.splice(0, blocks.length, ...textByIndex(change.message.content));
  }
}

/** What the client lacks of the answer so far: an append, or the whole text when it diverged. */
function unsent(streamed: Streamed, full: string): AgentEvent[] {
  const { sent } = streamed;
  streamed.sent = full;
  if (full === sent) {
    return [];
  }
  return full.startsWith(sent)
    ? [{ type: "text", delta: full.slice(sent.length) }]
    : [{ type: "text_replace", text: full }];
}

/** Finishes the streamed text and gives the client its identity in saved history. */
function finishText(entry: EntryRecord, text: string, streamed: Streamed): AgentEvent[] {
  const events = unsent(streamed, text);
  const entryId = String(entry.id);
  if (text !== "" && streamed.saved !== entryId) {
    streamed.saved = entryId;
    events.push({ type: "text_saved", entryId });
  }
  return events;
}

/**
 * Starts from a snapshot: the answer in flight, if any. Without one, the snapshot's last entry may
 * be the answer the client was receiving, which ended while it was behind.
 */
export function fromSnapshot(snapshot: SnapshotEvent, streamed: Streamed): AgentEvent[] {
  const { generation } = snapshot;
  if (generation?.retry !== undefined) {
    streamed.sent = "";
    streamed.blocks = [];
    return [{ type: "retry", attempt: generation.attempt, message: generation.retry.error }];
  }
  const partial = generation?.message;
  if (partial !== undefined) {
    if (streamed.saved !== undefined) {
      streamed.sent = "";
      streamed.saved = undefined;
    }
    streamed.blocks = textByIndex(partial.content);
    return unsent(streamed, stripStreamingRoutineSummary(streamed.blocks.join("")));
  }
  streamed.blocks = [];
  if (streamed.sent === "") {
    return [];
  }
  const ended = snapshot.entries.at(-1);
  const text = answerText(ended);
  return ended === undefined || text === "" ? [] : finishText(ended, text, streamed);
}

/** The text events of one Pi event. */
export function textEvents(event: PiEvent, streamed: Streamed): AgentEvent[] {
  if (event.type === "snapshot") {
    return fromSnapshot(event, streamed);
  }
  if (event.type === "message_start") {
    // A partial answer may already hold text when its first commit lands.
    const { message } = event;
    streamed.blocks = answerBlocks(message);
    streamed.sent = "";
    streamed.saved = undefined;
    return unsent(streamed, stripStreamingRoutineSummary(streamed.blocks.join("")));
  }
  if (event.type === "message_update") {
    event.changes.forEach((change) => {
      applyChange(streamed.blocks, change);
    });
    return unsent(streamed, stripStreamingRoutineSummary(streamed.blocks.join("")));
  }
  if (event.type === "message_end") {
    const message = event.entry.model?.[0];
    if (message?.role === "assistant" && message.stopReason === "error") {
      streamed.sent = "";
      streamed.blocks = [];
      return [];
    }
    return finishText(event.entry, answerText(event.entry), streamed);
  }
  return [];
}
