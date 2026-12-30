// A conversation's events for a chat client, from Pi Durable's agent events and Dipper's questions
// document. They are plain JSON, so the web server sends them as server-sent events without Pi.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  watchEvents,
  type AgentEvent as PiEvent,
  type Conversation,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { commandsOn, personKey } from "@dipper/core";
import { noteCard } from "../note-cards.ts";
import { closedForChat, watchQuestions } from "../conversations/questions-state.ts";
import type { QuestionsState } from "../conversations/docs.ts";
import { stoppedAtLimit } from "../hooks/run-limits.ts";
import { followedOf } from "../follow/followed-entry.ts";
import { routineInfoOf } from "../routines/routine-entry.ts";
import { imageRefs } from "../attachments/images.ts";
import { calledOf, namesOf } from "./called.ts";
import { textBlocks } from "../content/blocks.ts";
import { openedBy, scriptSteps } from "../conversations/script-steps.ts";
import { shownAfter, type Called, type Ended } from "../conversations/shown.ts";
import { displayedQuestions } from "./note-questions.ts";
import { infoFor, type Store } from "../conversations/conversations.ts";
import { sharedWatch } from "./shared-events.ts";
import { fromSnapshot, textEvents, type Streamed } from "./text.ts";
import type { AgentEvent } from "../types.ts";
import { runsSeveral } from "../content/command-names.ts";

const context = BACKGROUND_CONTEXT;

/** The commands that change something. A page showing what one changed reads it again. */
const WRITES = new Set(
  commandsOn({ name: "chat" }).flatMap(({ name, effects }) => (effects === "write" ? [name] : [])),
);

type Listener = (event: AgentEvent) => void;

/**
 * Whether a tool result entry is a success, and its text blocks: the command's result as JSON,
 * between the blocks of the label every result gets (content/result-label.ts).
 */
function resultOf(entry: EntryRecord | undefined): Ended {
  const message = entry?.model?.[0];
  if (entry === undefined || message?.role !== "toolResult") {
    return { ok: false, blocks: [], images: [] };
  }
  // The result is the entry's first message, so its pictures are the entry's first images.
  return {
    ok: !message.isError,
    blocks: textBlocks(message.content),
    details: message.details,
    images: imageRefs(String(entry.id), message, 0),
  };
}

/**
 * The events one tool event becomes. Calls a tool makes itself aren't shown. A call's end names
 * the same command its start did, which `sources` keeps by call ID.
 */
function toolEvents(event: PiEvent, sources: Map<string, Called>): AgentEvent[] {
  if (event.type === "tool_execution_start" && event.parentToolCallId === undefined) {
    const call = { name: event.toolName, arguments: event.args };
    const called = calledOf(call);
    sources.set(event.toolCallId, called);
    return [{ type: "tool_start", callId: event.toolCallId, ...namesOf(called) }];
  }
  if (event.type === "tool_execution_end" && event.parentToolCallId === undefined) {
    return endEvents(event, sources);
  }
  return [];
}

type ToolEnd = Extract<PiEvent, { type: "tool_execution_end" }>;

/** A call's end, then what it asks the client to do. */
function endEvents(event: ToolEnd, sources: Map<string, Called>): AgentEvent[] {
  const ended = resultOf(event.entry);
  const { ok, blocks } = ended;
  const called = sources.get(event.toolCallId) ?? { tool: event.toolName };
  const { tool } = called;
  const ran = runsSeveral(tool) ? scriptSteps(blocks) : undefined;
  const end: AgentEvent = {
    type: "tool_end",
    callId: event.toolCallId,
    tool,
    ok,
    ...(WRITES.has(tool) ? { wrote: true } : {}),
    ...(ran === undefined ? {} : { changed: ran.changed }),
    ...shownAfter(called, ended),
  };
  sources.delete(event.toolCallId);
  const opened = ran?.opened ?? (ok ? openedBy(tool, blocks) : undefined);
  return opened === undefined ? [end] : [end, { type: "open", ...opened }];
}

/**
 * What a change to one of the person's messages tells the chat, by the ID it was sent with: the
 * agent read it, or it was taken back before the agent did.
 */
function submissionEvents(event: PiEvent): AgentEvent[] {
  if (event.type !== "submission" || event.record.type !== "input") {
    return [];
  }
  const { status, entry, requestId } = event.record;
  if (requestId === undefined) {
    return [];
  }
  if (status === "placed") {
    return [{ type: "placed", requestId }];
  }
  return status === "unanswered" && entry === undefined ? [{ type: "withdrawn", requestId }] : [];
}

/** Dipper's line once a run it followed ended, or when a scheduled routine ran. */
function followedEvents(event: PiEvent): AgentEvent[] {
  if (event.type !== "message_end") {
    return [];
  }
  const line = routineInfoOf(event.entry)?.line;
  const shown = followedOf(event.entry) ?? (line === undefined ? undefined : { text: line });
  return shown === undefined ? [] : [{ type: "dipper", ...shown }];
}

/** The events one Pi event becomes, except a run's end, which needs reads. */
function mapEvent(event: PiEvent, streamed: Streamed, sources: Map<string, Called>): AgentEvent[] {
  if (event.type === "run_start") {
    return [{ type: "run_start" }];
  }
  if (event.type === "auto_retry_start") {
    return [{ type: "retry", attempt: event.attempt, message: event.errorMessage }];
  }
  return [
    ...textEvents(event, streamed),
    ...toolEvents(event, sources),
    ...submissionEvents(event),
    ...followedEvents(event),
  ];
}

/** What the person reads when the AI model fails, from what Pi kept of the failure. */
export function failureLine(detail: unknown): string {
  if (detail === "terminated") {
    return "The connection to the AI model was interrupted. Dipper couldn’t finish this reply.";
  }
  return typeof detail === "string" && detail !== "" ? detail : "The AI model failed.";
}

/**
 * Pi records every interrupted attempt, even ones it retries. Only the run's settlement says
 * it gave up. All inputs settle together in this batch, so report the first one's failure once.
 */
function modelFailure(
  end: Extract<PiEvent, { type: "run_end" }>,
  events: readonly PiEvent[],
): AgentEvent[] {
  for (const event of events) {
    if (event.type !== "submission" || event.record.id !== end.inputs[0]) {
      continue;
    }
    const { status, reason, detail } = event.record;
    if (status === "unanswered" && reason === "model_error") {
      return [{ type: "error", message: failureLine(detail) }];
    }
  }
  return [];
}

/** The run's end: the conversation's use so far, and whether the turn limit stopped it. */
async function runEnd(conversation: Conversation): Promise<AgentEvent> {
  const cut = await stoppedAtLimit(conversation);
  return cut ? { type: "run_end", stopped: "turn_limit" } : { type: "run_end" };
}

/** The questions events a change of the questions document makes. */
async function questionEvents(
  before: QuestionsState | null,
  after: QuestionsState,
  viewer: {
    readonly you: string;
    readonly owner: string | undefined;
    readonly looksAfter: readonly string[];
  },
): Promise<AgentEvent[]> {
  const previous = before === null ? {} : closedForChat(before);
  const closed = Object.entries(closedForChat(after))
    .filter(([id]) => previous[id] === undefined)
    .map(([id, by]): AgentEvent => ({ type: "questions_closed", id, by }));
  const shown = new Set(before?.open.map(({ id }) => id));
  const opened = after.open
    .filter(({ id }) => !shown.has(id))
    .map(async (set): Promise<AgentEvent> => ({
      type: "questions",
      ...(await displayedQuestions(set, viewer)),
    }));
  return [
    ...closed,
    ...(await Promise.all(opened)),
    ...summaryEvents(before, after),
    ...ranEvents(before, after, viewer.you),
    ...unaskedEvents(before, after),
  ];
}

/** The summary of each question that was waiting for one, now written or given up on. */
function summaryEvents(before: QuestionsState | null, after: QuestionsState): AgentEvent[] {
  const waiting = new Set(
    before?.open.flatMap(({ id, questions }) => (questions[0]?.summary === null ? [id] : [])),
  );
  return after.open.flatMap(({ id, questions, call }): AgentEvent[] => {
    if (noteCard(call?.command) !== undefined) {
      return [];
    }
    const summary = questions[0]?.summary;
    return waiting.has(id) && summary !== null
      ? [{ type: "question_summary", id, ...(summary === undefined ? {} : { summary }) }]
      : [];
  });
}

/** Each write Dipper let run without asking since `before`, for its step (hooks/auto-allow.ts). */
function unaskedEvents(before: QuestionsState | null, after: QuestionsState): AgentEvent[] {
  const shown = new Set(before?.recentUnasked?.map(({ callId }) => callId));
  return (after.recentUnasked ?? [])
    .filter(({ callId }) => !shown.has(callId))
    .map(({ callId, line }): AgentEvent => ({ type: "unasked", callId, text: line }));
}

/**
 * The end of each write Dipper ran since `before`, once the person allowed it, so the page reads
 * again what it changed. It has no start: the chat shows the person's choice, not a step.
 */
function ranEvents(
  before: QuestionsState | null,
  after: QuestionsState,
  you: string,
): AgentEvent[] {
  return Object.entries(after.ran ?? {})
    .filter(([id]) => before?.ran?.[id] === undefined)
    .flatMap(([id, { command, ok, conversation, openedApp, by = you }]): AgentEvent[] => [
      {
        type: "tool_end",
        callId: id,
        tool: command,
        ok,
        ...(WRITES.has(command) ? { wrote: true } : {}),
      },
      ...(conversation === undefined || by !== you
        ? []
        : [{ type: "open_conversation" as const, conversation }]),
      ...(openedApp === undefined || by !== you ? [] : [{ type: "open" as const, ...openedApp }]),
    ]);
}

export interface Watching {
  /** Checks now that the person may still read the conversation. */
  readonly check: () => Promise<void>;
  readonly stop: () => Promise<void>;
}

/**
 * Sends the conversation's events to the listener from now on, in order, starting with the
 * questions waiting for an answer, if any. Returns a function that stops it.
 */
export async function watchConversation(
  store: Store,
  { email, conversation }: { readonly email: string; readonly conversation: Conversation },
  toPerson: Listener,
): Promise<Watching> {
  const { harness } = store;
  const shared = await sharedWatch(store, { email, conversation }, toPerson);
  const stream = await watchEvents(harness, conversation.id, context);
  const questions = await watchQuestions(harness, conversation.id, context);
  const initial = questions?.value ?? null;
  // Questions settled before the watch began aren't news; open ones are.
  let seen: QuestionsState | null = initial === null ? null : { ...initial, open: [] };
  const sendQuestions = async (value: Readonly<QuestionsState> | null): Promise<void> => {
    if (value === null) {
      return;
    }
    const now = { ...value };
    await shared.pass(
      await questionEvents(seen, now, {
        you: personKey(email),
        owner: await owner(),
        looksAfter: await store.workspace.managed(personKey(email)),
      }),
    );
    seen = now;
  };
  /** Whose question it is when the set doesn't say, in a chat that was shared. */
  const owner = async (): Promise<string | undefined> => {
    const info = await infoFor(store, String(conversation.id));
    return info?.shared === true ? info.owner : undefined;
  };
  await sendQuestions(initial);
  questions?.start(sendQuestions);
  const streamed: Streamed = { blocks: [], sent: "" };
  // A watch that begins mid-answer starts from the text so far.
  await shared.pass(fromSnapshot(stream.snapshot, streamed));
  const sources = new Map<string, Called>();
  stream.start(async (events) => {
    const out: AgentEvent[] = [];
    for (const event of events) {
      out.push(...mapEvent(event, streamed, sources));
      if (event.type === "run_end") {
        out.push(...modelFailure(event, events), await runEnd(conversation));
      }
    }
    await shared.also(events);
    await shared.passTurn(out);
  });
  return {
    check: shared.check,
    stop: async () => {
      await Promise.all([stream.stop(), questions?.stop(), shared.stop()]);
    },
  };
}
