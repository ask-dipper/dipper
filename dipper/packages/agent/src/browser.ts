// What the chat routes send and the page reads (concept/chat.md), as schemas the page checks every
// reply and event against. A conversation's own shapes are core's, which its commands use too
// (packages/core/src/chat/conversation-schema.ts). The events are the agent's, here. Browser code
// imports this entry, so it reaches nothing but @dipper/core/browser and TypeBox: no Pi and no Node.
import {
  HistoryItem,
  McpToolUsed,
  OpenQuestions,
  Sharing,
  ToolDisplay,
  ViewOpened,
} from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

export {
  QuestionAnswer as Answer,
  BarSelection,
  DriverNodeSelection,
  PlanStatus,
  statusFrom,
  ThinkingLevel,
  type RunStatus,
  type AnsweredSet,
  ApprovalMode,
  Attachment,
  ChatStatus,
  ConversationDetail,
  ContextRead,
  ConversationSummary,
  CsvFile,
  CustomAppPreview,
  FileRef,
  FollowedRun,
  HistoryItem,
  ImageRef,
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  McpToolUsed,
  type MemorySaved,
  OpenQuestions,
  PageContext,
  Plan,
  type PlanStep,
  Question,
  SavedQuery,
  Script,
  ShownAnswer,
  ToolDisplay,
  strictQuestions,
} from "@dipper/core/browser";

/**
 * What a chat client sees while a conversation runs, as plain JSON for server-sent events. Tool
 * events name the command, and the end of a call carries the fields selected for chat.
 */
export const AgentEvent = Type.Union([
  Type.Object({ type: Type.Literal("run_start") }),
  Type.Object({ type: Type.Literal("text"), delta: Type.String() }),
  /** The current answer's whole text so far, replacing what the client shows of it. */
  Type.Object({ type: Type.Literal("text_replace"), text: Type.String() }),
  /** The current answer is saved under this entry ID in the conversation history. */
  Type.Object({ type: Type.Literal("text_saved"), entryId: Type.String() }),
  Type.Object({
    type: Type.Literal("tool_start"),
    callId: Type.String(),
    tool: Type.String(),
    mcp: Type.Optional(McpToolUsed),
    /** Set while Dipper may try out what a routine's function would change, before it asks. */
    tries: Type.Optional(Type.Literal(true)),
  }),
  Type.Object({
    type: Type.Literal("tool_end"),
    ...ToolDisplay.properties,
    /** True when the command changes something, so the page reads again what it shows. */
    wrote: Type.Optional(Type.Literal(true)),
    /** The commands a code run ran that changed something, even when its script then failed. */
    changed: Type.Optional(Type.Array(Type.String())),
    callId: Type.String(),
    tool: Type.String(),
    ok: Type.Boolean(),
  }),
  Type.Object({ type: Type.Literal("questions"), ...OpenQuestions.properties }),
  /** The AI summary of an open question is written, or, without one, won't be. */
  Type.Object({
    type: Type.Literal("question_summary"),
    id: Type.String(),
    summary: Type.Optional(Type.String()),
  }),
  Type.Object({ type: Type.Literal("questions_closed"), id: Type.String(), by: Type.String() }),
  /**
   * The agent opened a page with view.open: the client goes to `path`, or sets only `inputs` when
   * `app` is the app already open.
   */
  Type.Object({ type: Type.Literal("open"), ...Type.Omit(ViewOpened, ["url"]).properties }),
  /** Dipper created and opened a routine conversation, so the client switches to it. */
  Type.Object({ type: Type.Literal("open_conversation"), conversation: Type.String() }),
  /**
   * The agent read the person's message sent with `requestId`: one sent while it worked now sits
   * where it joined the reply (concept/chat.md#a-run-in-progress).
   */
  Type.Object({ type: Type.Literal("placed"), requestId: Type.String() }),
  /** The person's message sent with `requestId` was taken back before the agent read it. */
  Type.Object({ type: Type.Literal("withdrawn"), requestId: Type.String() }),
  Type.Object({ type: Type.Literal("retry"), attempt: Type.Number(), message: Type.String() }),
  /** Dipper let the write with this call ID run without asking. `text` is what the chat says. */
  Type.Object({ type: Type.Literal("unasked"), callId: Type.String(), text: Type.String() }),
  /** Dipper added its own line, such as when a run the agent started ended. */
  Type.Object({ type: Type.Literal("dipper"), text: Type.String() }),
  /** In a shared chat, a message or answers someone sent, or Dipper's line of who came and went. */
  Type.Object({ type: Type.Literal("item"), item: HistoryItem }),
  /** Who is in a shared chat, whom Dipper answers, and who waits, whenever it changes. */
  Type.Object({ type: Type.Literal("sharing"), sharing: Sharing }),
  /** The person can no longer read the chat. Nothing follows. */
  Type.Object({ type: Type.Literal("closed") }),
  /** The AI model failed after Pi Durable's retries. */
  Type.Object({ type: Type.Literal("error"), message: Type.String() }),
  /**
   * The run ended; `stopped` says why it was cut off. The conversation's use so far is
   * Agent.usage's to say.
   */
  Type.Object({
    type: Type.Literal("run_end"),
    stopped: Type.Optional(Type.Literal("turn_limit")),
  }),
]);
export type AgentEvent = Static<typeof AgentEvent>;

/**
 * What a conversation's event stream sends: the agent's events, and `idle` once the agent isn't
 * working on the conversation, so a page that missed a run's end while its stream was down stops
 * waiting.
 */
export const StreamEvent = Type.Union([
  ...AgentEvent.anyOf,
  Type.Object({ type: Type.Literal("idle") }),
]);
export type StreamEvent = Static<typeof StreamEvent>;

const displayKeys = Object.keys(ToolDisplay.properties).filter((key): key is keyof ToolDisplay =>
  Object.hasOwn(ToolDisplay.properties, key),
);

/** Keeps the defined display fields from an event already checked against the wire schema. */
export function toolDisplayOf(result: Readonly<ToolDisplay>): ToolDisplay {
  const display: ToolDisplay = {};
  for (const key of displayKeys) {
    const value = result[key];
    if (value !== undefined) {
      Object.assign(display, { [key]: value });
    }
  }
  return display;
}

/**
 * An event from the stream, or undefined for one the page doesn't know, such as a kind a newer
 * server sends, which the page skips.
 */
export function eventOf(data: unknown): StreamEvent | undefined {
  return Value.Check(StreamEvent, data) ? data : undefined;
}
