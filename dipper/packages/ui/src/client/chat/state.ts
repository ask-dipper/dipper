// What the chat shows of one conversation: its stored history, and the run in progress built up from
// the agent's events. The history is the truth once a run ends, so the run's own part is dropped
// whenever a fresh history arrives after it.
import type { Message } from "../page-chat.ts";
import type { ConversationSetting } from "./chat-api.ts";
import {
  toolDisplayOf,
  type StreamEvent,
  type Answer,
  type AnsweredSet,
  type ConversationDetail,
  type FollowedRun,
  type HistoryItem,
  type McpToolUsed,
  type OpenQuestions,
  type ApprovalMode,
  type ToolDisplay,
} from "@dipper/agent/browser";
import type { Sharing } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { isSaved, isSharedEvent, withSharedEvent } from "./shared-state.ts";

/**
 * A piece of the run in progress: text the agent is writing, a command it runs, or a message the
 * person wrote while it worked, where the agent read it.
 */
export type Segment =
  | { readonly kind: "text"; readonly text: string; readonly entryId?: string }
  | ({ readonly kind: "person" } & Submitted)
  /** Dipper's own line, such as when a run the agent started ended. It is saved once it shows. */
  | { readonly kind: "dipper"; readonly text: string }
  /** What someone else in a shared chat wrote or answered. */
  | { readonly kind: "item"; readonly item: HistoryItem }
  | (Readonly<ToolDisplay> & {
      readonly kind: "tool";
      readonly callId: string;
      readonly tool: string;
      readonly state: "running" | "ok" | "failed";
      /** Set when Dipper let this write run without asking: what the chat says of it. */
      readonly unasked?: string;
      /** The MCP server's tool it calls. */
      readonly mcp?: McpToolUsed;
    });

/** A message in the browser, with the ID used to send it and find it in saved history. */
export interface Submitted {
  readonly message: Message;
  readonly requestId: string;
}

export interface ChatView {
  /** The conversation shown. None for a new chat that has no message yet. */
  readonly conversation?: string | undefined;
  /** Whether the conversation is opening, with nothing of it to show yet. */
  readonly opening?: boolean | undefined;
  /** How the conversation's writes are approved, and the modes it can have. */
  readonly approval?: ApprovalMode | undefined;
  readonly approvals?: readonly ApprovalMode[] | undefined;
  /** Who is in the chat and who waits, once it was shared (concept/chat.md#shared-chats). */
  readonly sharing?: Sharing | undefined;
  /** Whose turn Dipper is on in a shared chat, or was last. */
  readonly turn?: string | undefined;
  /** Set once the person lost the chat, such as when its owner removed them. */
  readonly closed?: boolean | undefined;
  readonly history: readonly HistoryItem[];
  /** The runs Dipper waits on for this conversation (concept/chat.md#a-followed-run). */
  readonly following?: readonly FollowedRun[] | undefined;
  readonly questions: readonly OpenQuestions[];
  /** Questions the person just answered, shown until the history holds them. */
  readonly settled: readonly AnsweredSet[];
  /** The run in progress, oldest piece first. */
  readonly live: readonly Segment[];
  /** Writes known to have run without asking before their step showed, by call. */
  readonly unaskedEarly?: Readonly<Record<string, string>> | undefined;
  /** The person's message, shown until the history holds it. */
  readonly sent?: Submitted | undefined;
  /** The messages sent while the agent works that it hasn't read yet, oldest first. */
  readonly waiting: readonly Submitted[];
  /** A message sent while the agent worked whose send failed, which Try again sends again. */
  readonly unsent?: Message | undefined;
  readonly running: boolean;
  /** The first message is still waiting for its conversation or stream. */
  readonly starting?: boolean | undefined;
  /** The current request has asked the person for a decision. */
  readonly asked?: boolean | undefined;
  /** Why the last run, message, or chat action failed. */
  readonly problem?: string | undefined;
  /** Whether sending the last message again addresses the problem. */
  readonly canResend?: boolean | undefined;
  /** Progress message while the agent retries the model call. */
  readonly retrying?: string | undefined;
  /** Why the agent stopped before it finished. */
  readonly stopped?: "turn_limit" | undefined;
}

/** What the view keeps of a conversation the server sent. */
export type Detail = Pick<
  ConversationDetail,
  "history" | "questions" | "approval" | "approvals" | "following" | "sharing"
>;

export type ChatAction =
  /** A conversation's history arrived. One for a conversation no longer shown is dropped. */
  | {
      readonly type: "loaded";
      readonly conversation: string;
      readonly detail: Detail;
    }
  | {
      readonly type: "setting";
      readonly conversation: string | undefined;
      readonly setting: ConversationSetting;
    }
  | { readonly type: "event"; readonly event: StreamEvent }
  | { readonly type: "sent"; readonly submission: Submitted; readonly starting?: true }
  /** The person wrote while the agent works. The message waits until the agent reads it. */
  | { readonly type: "waiting"; readonly submission: Submitted }
  /**
   * The person's answers to one set of questions reached the server. It carries the questions,
   * since the stream may close them before the answer returns.
   */
  | {
      readonly type: "answered";
      readonly conversation: string;
      readonly open: OpenQuestions;
      readonly answers: readonly Answer[];
    }
  /** The stream reopened or needs to reconnect. */
  | { readonly type: "connection"; readonly connected: boolean }
  /** Something failed in a conversation. One for a conversation no longer shown is dropped. */
  | {
      readonly type: "failed";
      readonly conversation: string | undefined;
      readonly message: string;
      readonly operation?: "send" | "stop" | "withdraw" | "setting";
      /** The ID of the message whose send failed, when it was sent while the agent worked. */
      readonly requestId?: string;
    }
  | { readonly type: "first_settled"; readonly cancelled?: true }
  /** A new chat's first message made its conversation. */
  | { readonly type: "began"; readonly conversation: string }
  /** Another conversation, or a new one, opens, showing at once what is kept of it, if anything. */
  | {
      readonly type: "reset";
      readonly conversation: string | undefined;
      readonly kept?: Detail | undefined;
    };

export const EMPTY_VIEW: ChatView = {
  history: [],
  questions: [],
  settled: [],
  live: [],
  waiting: [],
  running: false,
};

/** The run's pieces with text added to the last piece of text, or a new one after a command. */
function addText(live: readonly Segment[], text: string, replace: boolean): Segment[] {
  const last = live.at(-1);
  if (last?.kind !== "text" || last.entryId !== undefined) {
    return [...live, { kind: "text", text }];
  }
  return [...live.slice(0, -1), { kind: "text", text: replace ? text : last.text + text }];
}

/** Matches the finished live answer to the same entry in an overlapping history read. */
function saveText(view: ChatView, entryId: string): readonly Segment[] {
  const last = view.live.at(-1);
  if (last?.kind !== "text" || last.entryId !== undefined) {
    return view.live;
  }
  const earlier = view.live.slice(0, -1);
  return view.history.some((item) => item.type === "agent" && item.entryId === entryId)
    ? earlier
    : [...earlier, { ...last, entryId }];
}

function endTool(
  live: readonly Segment[],
  event: Extract<StreamEvent, { type: "tool_end" }>,
): Segment[] {
  const { callId, ok } = event;
  const shown = toolDisplayOf(event);
  return live.map((segment) =>
    segment.kind === "tool" && segment.callId === callId
      ? { ...segment, state: ok ? "ok" : "failed", ...shown }
      : segment,
  );
}

/** The run's steps, changed by an event about one of them. */
function toolsAfter(view: ChatView, event: StreamEvent): readonly Segment[] {
  const { live } = view;
  if (event.type === "tool_start") {
    const { callId, tool, mcp } = event;
    if (view.history.some((item) => item.type === "tool_result" && item.callId === callId)) {
      return live;
    }
    const unasked = view.unaskedEarly?.[callId];
    const mark = {
      ...(unasked === undefined ? {} : { unasked }),
      ...(mcp === undefined ? {} : { mcp }),
    };
    return [...live, { kind: "tool", callId, tool, state: "running", ...mark }];
  }
  if (event.type === "unasked") {
    return live.map((segment) =>
      segment.kind === "tool" && segment.callId === event.callId
        ? { ...segment, unasked: event.text }
        : segment,
    );
  }
  return event.type === "tool_end" ? endTool(live, event) : live;
}

/** Drop only the interrupted attempt, never a saved reply or a command that already ran. */
function withoutPartial(live: readonly Segment[]): readonly Segment[] {
  const last = live.at(-1);
  return last?.kind === "text" && last.entryId === undefined ? live.slice(0, -1) : live;
}

/** The view's run, changed by an event that adds to it. */
function liveAfter(view: ChatView, event: StreamEvent): readonly Segment[] {
  const { live } = view;
  if (event.type === "placed") {
    const read = view.waiting.find(({ requestId }) => requestId === event.requestId);
    return read === undefined ? live : [...live, { kind: "person", ...read }];
  }
  if (event.type === "dipper") {
    return [...live, { kind: "dipper", text: event.text }];
  }
  if (event.type === "text") {
    return addText(live, event.delta, false);
  }
  if (event.type === "text_replace") {
    return event.text === "" ? withoutPartial(live) : addText(live, event.text, true);
  }
  if (event.type === "text_saved") {
    return saveText(view, event.entryId);
  }
  if (event.type === "retry" || event.type === "error") {
    return withoutPartial(live);
  }
  return toolsAfter(view, event);
}

/** The open question with its summary, or without the place kept for one that didn't come. */
function summarized(
  { questions: [asked, ...others], ...open }: OpenQuestions,
  { summary }: { readonly summary?: string },
): OpenQuestions {
  if (asked === undefined) {
    return { ...open, questions: others };
  }
  const { summary: _place, ...question } = asked;
  return {
    ...open,
    questions: [summary === undefined ? question : { ...question, summary }, ...others],
  };
}

function questionsAfter(view: ChatView, event: StreamEvent): readonly OpenQuestions[] {
  if (event.type === "questions") {
    const known = view.questions.some(({ id }) => id === event.id);
    return known
      ? view.questions
      : [
          ...view.questions,
          {
            id: event.id,
            kind: event.kind,
            questions: event.questions,
            ...(event.by === undefined ? {} : { by: event.by }),
          },
        ];
  }
  if (event.type === "question_summary") {
    return view.questions.map((open) => (open.id === event.id ? summarized(open, event) : open));
  }
  if (event.type === "questions_closed") {
    return view.questions.filter(({ id }) => id !== event.id);
  }
  return view.questions;
}

/** Events that show the agent at work. */
const WORKING = new Set<StreamEvent["type"]>(["text", "text_replace", "tool_start"]);

/** The run's state after an event: whether it runs, and what went wrong. */
function runAfter(event: StreamEvent): Partial<ChatView> {
  if (event.type === "run_start") {
    return { running: true, problem: undefined, retrying: undefined, stopped: undefined };
  }
  // Pi announces a retry before it closes the failed message. Its withdrawal isn't new work.
  if (WORKING.has(event.type) && !(event.type === "text_replace" && event.text === "")) {
    return { running: true, retrying: undefined };
  }
  if (event.type === "retry") {
    const retrying =
      event.message === "terminated"
        ? "Connection interrupted. Trying again…"
        : "The AI model is busy. Trying again…";
    return { running: true, retrying };
  }
  if (event.type === "error") {
    return { problem: event.message, retrying: undefined };
  }
  if (event.type === "run_end") {
    return { running: false, retrying: undefined, stopped: event.stopped };
  }
  if (event.type === "idle") {
    return { running: false, retrying: undefined };
  }
  return {};
}

function withEvent(view: ChatView, event: StreamEvent): ChatView {
  if (isSharedEvent(event)) {
    return withSharedEvent(view, event);
  }
  return {
    ...view,
    ...runAfter(event),
    ...(event.type === "questions" ? { asked: true } : {}),
    ...(event.type === "error" ? { canResend: view.asked !== true } : {}),
    live: liveAfter(view, event),
    ...(event.type === "unasked"
      ? { unaskedEarly: { ...view.unaskedEarly, [event.callId]: event.text } }
      : {}),
    waiting:
      event.type === "placed" || event.type === "withdrawn"
        ? view.waiting.filter(({ requestId }) => requestId !== event.requestId)
        : view.waiting,
    questions: questionsAfter(view, event),
  };
}

/** The last of the run's pieces that the history covers, by its place. */
function coveredBy(
  live: readonly Segment[],
  history: readonly HistoryItem[],
  saved: ReadonlySet<string>,
  results: ReadonlySet<string>,
): number {
  // The history covers the live prefix through its last saved follow-up or Dipper line.
  let through = live.findLastIndex(
    (segment) =>
      (segment.kind === "person" && saved.has(segment.requestId)) ||
      (segment.kind === "item" && isSaved(history, saved, segment.item)) ||
      segment.kind === "dipper",
  );
  // A saved result also covers the text before its call. Stop at the first call without a saved
  // result so an overlapping call's later result does not hide unfinished work.
  for (let index = through + 1; index < live.length; index++) {
    const segment = live[index];
    if (segment?.kind === "tool") {
      if (!results.has(segment.callId)) {
        break;
      }
      through = index;
    }
  }
  return through;
}

function withDetail(view: ChatView, detail: Detail) {
  const { history, questions, following, sharing } = detail;
  const { approval, approvals } = detail;
  const saved = new Set(
    history.flatMap((item) =>
      item.type === "person" && item.requestId !== undefined ? [item.requestId] : [],
    ),
  );
  const results = new Set(
    history.flatMap((item) => (item.type === "tool_result" ? [item.callId] : [])),
  );
  const answers = new Set(
    history.flatMap((item) =>
      item.type === "agent" && item.entryId !== undefined ? [item.entryId] : [],
    ),
  );
  const through = coveredBy(view.live, history, saved, results);
  return {
    ...view,
    opening: undefined,
    // A history read again is most often the same, and then nothing draws again.
    history: Value.Equal(view.history, history) ? view.history : history,
    questions,
    approval,
    approvals,
    following,
    sharing,
    turn: sharing?.answering ?? view.turn,
    asked: view.asked === true || questions.length > 0,
    settled: [],
    live: view.running
      ? view.live.slice(through + 1).filter((segment) => {
          if (segment.kind === "tool") {
            return !results.has(segment.callId);
          }
          return (
            segment.kind !== "text" ||
            segment.entryId === undefined ||
            !answers.has(segment.entryId)
          );
        })
      : [],
    sent: view.sent !== undefined && saved.has(view.sent.requestId) ? undefined : view.sent,
    waiting: view.waiting.filter(({ requestId }) => !saved.has(requestId)),
  };
}

/** What to keep of the view's conversation to show it again at once. None before it loads. */
export function detailOf(view: ChatView): Detail | undefined {
  const { history, questions } = view;
  const { approval, approvals, following, sharing } = view;
  // A run in progress, and what the person just sent, come back with the stream and a fresh read.
  return history.length === 0
    ? undefined
    : {
        history: [...history],
        questions: [...questions],
        ...(approval === undefined ? {} : { approval }),
        ...(approvals === undefined ? {} : { approvals: [...approvals] }),
        ...(following === undefined ? {} : { following: [...following] }),
        ...(sharing === undefined ? {} : { sharing }),
      };
}

function opened(conversation: string | undefined, kept: Detail | undefined): ChatView {
  const view = { ...EMPTY_VIEW, conversation };
  if (kept !== undefined) {
    return withDetail(view, kept);
  }
  return conversation === undefined ? view : { ...view, opening: true };
}

/** Whether the action is for a conversation the view no longer shows. */
const isStale = (view: ChatView, action: ChatAction): boolean =>
  (action.type === "loaded" ||
    action.type === "failed" ||
    action.type === "setting" ||
    action.type === "answered") &&
  action.conversation !== view.conversation;

/** The view with one set of questions moved from waiting to answered, even once closed. */
function withAnswers(view: ChatView, open: OpenQuestions, answers: readonly Answer[]): ChatView {
  return {
    ...view,
    questions: view.questions.filter((each) => each.id !== open.id),
    settled: [
      ...view.settled,
      { kind: open.kind, questions: open.questions, answers: [...answers] },
    ],
  };
}

type SendChange = Extract<ChatAction, { type: "sent" | "waiting" | "failed" | "first_settled" }>;

const KEEP_RUNNING = new Set<string>(["stop", "withdraw", "setting"]);

/** The view once something failed. A failed send of a message that waited leaves the run going. */
function failedState(view: ChatView, action: Extract<ChatAction, { type: "failed" }>): ChatView {
  const unsent = view.waiting.find(({ requestId }) => requestId === action.requestId);
  const goesOn = action.operation !== undefined && KEEP_RUNNING.has(action.operation);
  return {
    ...view,
    opening: undefined,
    running: (goesOn || unsent !== undefined) && view.running,
    starting: action.operation === "setting" ? view.starting : undefined,
    problem: action.message,
    canResend: action.operation === "send",
    waiting: view.waiting.filter((each) => each !== unsent),
    unsent: unsent?.message ?? view.unsent,
  };
}

function sentState(view: ChatView, action: SendChange): ChatView {
  switch (action.type) {
    case "sent":
      return {
        ...view,
        sent: action.submission,
        running: true,
        asked: undefined,
        starting: action.starting,
        canResend: undefined,
        problem: undefined,
        stopped: undefined,
        unsent: undefined,
      };
    case "waiting": {
      // Sent again after a failed send, it takes the place it had.
      const others = view.waiting.filter(
        ({ requestId }) => requestId !== action.submission.requestId,
      );
      return {
        ...view,
        waiting: [...others, action.submission],
        canResend: undefined,
        problem: undefined,
        unsent: undefined,
      };
    }
    case "first_settled":
      return action.cancelled === true
        ? { ...view, starting: undefined, running: false, sent: undefined }
        : { ...view, starting: undefined };
    case "failed":
      return failedState(view, action);
  }
}

const SEND_CHANGES = new Set<ChatAction["type"]>(["sent", "waiting", "failed", "first_settled"]);

function isSendChange(action: ChatAction): action is SendChange {
  return SEND_CHANGES.has(action.type);
}

const RECONNECTING = "The chat connection closed. Reconnecting…";

function streamState(view: ChatView, connected: boolean): ChatView {
  if (connected) {
    const { problem } = view;
    return { ...view, live: [], problem: problem === RECONNECTING ? undefined : problem };
  }
  return view.problem === undefined ? { ...view, problem: RECONNECTING } : view;
}

export function chatReducer(view: ChatView, action: ChatAction): ChatView {
  if (isStale(view, action)) {
    return view;
  }
  if (isSendChange(action)) {
    return sentState(view, action);
  }
  switch (action.type) {
    case "loaded":
      return withDetail(view, action.detail);
    case "setting":
      return { ...view, ...action.setting };
    case "event":
      return withEvent(view, action.event);
    case "answered":
      return withAnswers(view, action.open, action.answers);
    case "connection":
      return streamState(view, action.connected);
    case "began":
      return { ...view, conversation: action.conversation };
    case "reset":
      return opened(action.conversation, action.kept);
  }
}
