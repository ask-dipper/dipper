// A conversation's events for a chat client, from Pi Durable's agent events and Dipper's questions
// document. They are plain JSON, so the web server sends them as server-sent events without Pi.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  watchEvents,
  type AgentEvent as PiEvent,
  type Conversation,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { commandsOn, pathOf, ViewOpened, ViewSet } from "@dipper/core";
import { closedForChat, watchQuestions } from "../conversations/questions-state.ts";
import type { QuestionsState } from "../conversations/docs.ts";
import { stoppedAtLimit } from "../hooks/run-limits.ts";
import { followedOf } from "../follow/followed-entry.ts";
import { routineOf } from "../routines/routine-entry.ts";
import { imageRefs } from "../attachments/images.ts";
import { phraseOf, type SettledPhrase } from "../phrases/phrases.ts";
import { calledOf } from "./called.ts";
import { resultIn, textBlocks } from "../content/blocks.ts";
import { phraseShown, shownOf, type Called } from "../conversations/shown.ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Runtime } from "../runtime.ts";
import { fromSnapshot, textEvents, type Streamed } from "./text.ts";
import type { ImageRef } from "../browser.ts";
import type { AgentEvent } from "../types.ts";

const context = BACKGROUND_CONTEXT;

/** The command that takes the person to a page, whose result the client follows. */
const VIEW_OPEN = "view.open";

/** The commands that change something. A page showing what one changed reads it again. */
const WRITES = new Set(
  commandsOn({ name: "chat" }).flatMap(({ name, effects }) => (effects === "write" ? [name] : [])),
);

type Listener = (event: AgentEvent) => void;

/**
 * Whether a tool result entry is a success, and its text blocks: the command's result as JSON,
 * between the blocks of the label every result gets (command-runtime/result-label.ts).
 */
function resultOf(entry: EntryRecord | undefined): {
  ok: boolean;
  blocks: string[];
  image?: ImageRef;
} {
  const message = entry?.model?.[0];
  if (entry === undefined || message?.role !== "toolResult") {
    return { ok: false, blocks: [] };
  }
  // The result is the entry's first message, so its screenshot is the entry's first image.
  const [image] = imageRefs(String(entry.id), message, 0);
  return {
    ok: !message.isError,
    blocks: textBlocks(message.content),
    ...(image === undefined || message.isError ? {} : { image }),
  };
}

const isOpened = (value: unknown): value is Static<typeof ViewOpened> =>
  Value.Check(ViewOpened, value);

/** The command that switches light and dark mode and changes the accent, which the client shows. */
const VIEW_SET = "view.set";

const isViewSet = (value: unknown): value is Static<typeof ViewSet> => Value.Check(ViewSet, value);

/** The mode and the accent a successful view.set call chose, from its result: either or both. */
function choicesOf(blocks: readonly string[]): AgentEvent[] {
  const set = resultIn(blocks, isViewSet)?.result;
  const events: AgentEvent[] = [];
  if (set?.mode !== undefined) {
    events.push({ type: "mode", mode: set.mode });
  }
  if (set?.accent !== undefined) {
    events.push({ type: "accent", accent: set.accent });
  }
  return events;
}

/** The command that starts a new app's draft, which the client then opens. */
const NEW_APP = new Set(["app.create", "app.copy"]);

/** What a new draft result says of the new app: its id, and its title in the draft. */
const Created = Type.Object({
  id: Type.String(),
  app: Type.Union([Type.Object({ title: Type.String() }), Type.Null()]),
});

const isCreated = (value: unknown): value is Static<typeof Created> => Value.Check(Created, value);

/**
 * The page of the app a successful app creation or copy call made, so the person sees its draft without
 * looking for it (concept/chat.md#three-kinds-of-agent-action). Opening it publishes nothing.
 */
function createdOf(blocks: readonly string[]): AgentEvent[] {
  const created = resultIn(blocks, isCreated)?.result;
  if (created === undefined) {
    return [];
  }
  const { id, app } = created;
  return [
    { type: "open", title: app?.title ?? id, path: pathOf({ page: "app", app: id }), app: id },
  ];
}

/** What a successful call asks the client to do: go to a page, or show a mode or an accent. */
function viewEvents(tool: string, blocks: readonly string[]): AgentEvent[] {
  if (tool === VIEW_OPEN || tool === "app.workbook.create") {
    return openedOf(blocks);
  }
  if (NEW_APP.has(tool)) {
    return createdOf(blocks);
  }
  return tool === VIEW_SET ? choicesOf(blocks) : [];
}

/** Pages opened by view.open and newly created spreadsheets. */
function openedOf(blocks: readonly string[]): AgentEvent[] {
  const opened = resultIn(blocks, isOpened)?.result;
  if (opened === undefined) {
    return [];
  }
  // The link is for the CLI and the external MCP. The chat client goes to the path.
  const { title, path, app, inputs } = opened;
  return [
    {
      type: "open",
      title,
      path,
      ...(app === undefined ? {} : { app }),
      ...(inputs === undefined ? {} : { inputs }),
    },
  ];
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
    return [{ type: "tool_start", callId: event.toolCallId, tool: called.tool }];
  }
  if (event.type === "tool_execution_end" && event.parentToolCallId === undefined) {
    const { ok, blocks, image } = resultOf(event.entry);
    const called = sources.get(event.toolCallId) ?? { tool: event.toolName };
    const { tool } = called;
    const end: AgentEvent = {
      type: "tool_end",
      callId: event.toolCallId,
      tool,
      ok,
      ...(WRITES.has(tool) ? { wrote: true } : {}),
      ...(ok ? shownOf(called, blocks) : {}),
      ...(image === undefined ? {} : { image }),
    };
    sources.delete(event.toolCallId);
    return ok ? [end, ...viewEvents(tool, blocks)] : [end];
  }
  return [];
}

/**
 * The events a phrase Dipper settled itself becomes (concept/agent-runtime.md#phrases): what the
 * chat sees when the AI model runs the command and replies, without a run of the AI model's.
 */
function phraseEvents({ callId, command, reply, blocks }: SettledPhrase): AgentEvent[] {
  return [
    { type: "run_start" },
    { type: "tool_start", callId, tool: command },
    { type: "tool_end", callId, tool: command, ok: true, ...phraseShown({ command, blocks }) },
    ...viewEvents(command, blocks),
    { type: "text", delta: reply },
  ];
}

/** The settled phrase a Pi event wrote, if it wrote one. */
const settledBy = (event: PiEvent): SettledPhrase | undefined =>
  event.type === "message_end" ? phraseOf(event.entry) : undefined;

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
  const text =
    event.type === "message_end" ? (followedOf(event.entry) ?? routineOf(event.entry)) : undefined;
  return text === undefined ? [] : [{ type: "dipper", text }];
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
async function runEnd(runtime: Runtime, conversation: Conversation): Promise<AgentEvent> {
  const { messages } = await conversation.context(context);
  const cut = stoppedAtLimit(messages, runtime.maxTurns);
  return cut ? { type: "run_end", stopped: "turn_limit" } : { type: "run_end" };
}

/** The questions events a change of the questions document makes. */
function questionEvents(before: QuestionsState | null, after: QuestionsState): AgentEvent[] {
  const previous = before === null ? {} : closedForChat(before);
  const closed = Object.entries(closedForChat(after))
    .filter(([id]) => previous[id] === undefined)
    .map(([id, by]): AgentEvent => ({ type: "questions_closed", id, by }));
  const shown = new Set(before?.open.map(({ id }) => id));
  const opened = after.open
    .filter(({ id }) => !shown.has(id))
    .map(({ id, kind, questions }): AgentEvent => ({ type: "questions", id, kind, questions }));
  return [...closed, ...opened, ...ranEvents(before, after), ...unaskedEvents(before, after)];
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
function ranEvents(before: QuestionsState | null, after: QuestionsState): AgentEvent[] {
  return Object.entries(after.ran ?? {})
    .filter(([id]) => before?.ran?.[id] === undefined)
    .flatMap(([id, { command, ok, conversation, openedApp }]): AgentEvent[] => [
      {
        type: "tool_end",
        callId: id,
        tool: command,
        ok,
        ...(WRITES.has(command) ? { wrote: true } : {}),
      },
      ...(conversation === undefined ? [] : [{ type: "open_conversation" as const, conversation }]),
      ...(openedApp === undefined ? [] : [{ type: "open" as const, ...openedApp }]),
    ]);
}

/**
 * Sends the conversation's events to the listener from now on, in order, starting with the
 * questions waiting for an answer, if any. Returns a function that stops it.
 */
export async function watchConversation(
  runtime: Runtime,
  conversation: Conversation,
  listener: Listener,
): Promise<() => Promise<void>> {
  const harness = runtime.harness();
  const stream = await watchEvents(harness, conversation.id, context);
  const questions = await watchQuestions(harness, conversation.id, context);
  const initial = questions?.value ?? null;
  // Questions settled before the watch began aren't news; open ones are.
  let seen: QuestionsState | null = initial === null ? null : { ...initial, open: [] };
  const sendQuestions = (value: Readonly<QuestionsState> | null): void => {
    if (value === null) {
      return;
    }
    const now = { ...value };
    questionEvents(seen, now).forEach(listener);
    seen = now;
  };
  sendQuestions(initial);
  questions?.start(async (value) => {
    sendQuestions(value);
    return Promise.resolve();
  });
  const streamed: Streamed = { blocks: [], sent: "" };
  // A watch that begins mid-answer starts from the text so far.
  fromSnapshot(stream.snapshot, streamed).forEach(listener);
  const sources = new Map<string, Called>();
  stream.start(async (events) => {
    for (const event of events) {
      const phrase = settledBy(event);
      if (phrase !== undefined) {
        phraseEvents(phrase).forEach(listener);
        // No run of the AI model's started, so no turn limit could have cut it.
        listener({ type: "run_end" });
        continue;
      }
      mapEvent(event, streamed, sources).forEach(listener);
      if (event.type === "run_end") {
        modelFailure(event, events).forEach(listener);
        listener(await runEnd(runtime, conversation));
      }
    }
  });
  return async () => {
    await Promise.all([stream.stop(), questions?.stop()]);
  };
}
