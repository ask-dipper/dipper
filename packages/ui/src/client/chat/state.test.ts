// A conversation's view built from its history and the agent's events.
import { describe, expect, it } from "bun:test";
import { chatReducer, EMPTY_VIEW, type ChatAction, type ChatView } from "./state.ts";
import { eventOf, type StreamEvent, type HistoryItem } from "@dipper/agent/browser";

const C1: ChatView = { ...EMPTY_VIEW, conversation: "c1" };
const play = (actions: readonly ChatAction[], from: ChatView = C1): ChatView =>
  actions.reduce(chatReducer, from);

const event = (value: StreamEvent): ChatAction => ({ type: "event", event: value });

const QUESTIONS = [
  {
    header: "Revenue",
    question: "Which revenue do you mean?",
    options: [
      { label: "Net revenue", description: "After discounts" },
      { label: "Gross sales", description: "Before discounts" },
    ],
  },
];

const OPEN = { id: "q1", kind: "ask" as const, questions: QUESTIONS };

describe("the chat's view", () => {
  it("builds the answer from text and commands, in order", () => {
    const view = play([
      { type: "sent", submission: { message: { text: "Revenue?" }, requestId: "r1" } },
      event({ type: "run_start" }),
      event({ type: "text", delta: "Let me " }),
      event({ type: "text", delta: "check." }),
      event({ type: "tool_start", callId: "c1", tool: "query.run" }),
      event({ type: "tool_end", callId: "c1", tool: "query.run", ok: true }),
      event({ type: "text", delta: "It was " }),
      event({ type: "text_replace", text: "It was $41,200." }),
    ]);
    expect(view.running).toBe(true);
    expect(view.sent).toEqual({ message: { text: "Revenue?" }, requestId: "r1" });
    expect(view.live).toEqual([
      { kind: "text", text: "Let me check." },
      { kind: "tool", callId: "c1", tool: "query.run", state: "ok" },
      { kind: "text", text: "It was $41,200." },
    ]);
  });

  it("keeps the screenshot a command's end names", () => {
    const image = { ref: "e.0", mimeType: "image/jpeg" };
    const view = play([
      event({ type: "tool_start", callId: "c1", tool: "view.screenshot" }),
      event({ type: "tool_end", callId: "c1", tool: "view.screenshot", ok: true, image }),
    ]);
    expect(view.live).toEqual([
      { kind: "tool", callId: "c1", tool: "view.screenshot", state: "ok", image },
    ]);
  });

  it("keeps only the display fields from a command's end", () => {
    const query = { name: "q12345", columns: [], rows: [], asOf: null };
    const end = eventOf({
      type: "tool_end",
      callId: "c1",
      tool: "query.run",
      ok: true,
      wrote: true,
      query,
      extra: "a field from a newer server",
    });
    if (end === undefined) {
      throw new Error("Expected the tool end to be read");
    }
    const view = play([event({ type: "tool_start", callId: "c1", tool: "query.run" }), event(end)]);
    expect(view.live).toStrictEqual([
      { kind: "tool", callId: "c1", tool: "query.run", state: "ok", query },
    ]);
  });

  it("drops the run once the history after it arrives", () => {
    const history = [
      { type: "person" as const, text: "Revenue?", requestId: "r1" },
      { type: "agent" as const, text: "It was $41,200." },
    ];
    const view = play([
      { type: "sent", submission: { message: { text: "Revenue?" }, requestId: "r1" } },
      event({ type: "text", delta: "It was $41,200." }),
      event({ type: "run_end" }),
      { type: "loaded", conversation: "c1", detail: { history, questions: [] } },
    ]);
    expect(view).toMatchObject({ history, live: [], running: false });
    expect(view.sent).toBeUndefined();
  });

  it("keeps an image-only send until history has its ID, not just another image", () => {
    const image = { mimeType: "image/png" as const, base64: "iVBORw0KGgo=" };
    const submission = { message: { text: "", images: [image] }, requestId: "r1" };
    const sent: ChatAction = { type: "sent", submission };
    const loaded = (history: HistoryItem[]): ChatAction => ({
      type: "loaded",
      conversation: "c1",
      detail: { history, questions: [] },
    });
    const stored = {
      type: "person" as const,
      text: "",
      images: [{ ref: "e1.0", mimeType: "image/png" }],
    };
    const before = play([sent, loaded([{ ...stored, requestId: "older" }])]);
    expect(before.sent).toEqual(submission);
    const after = play([sent, loaded([{ ...stored, requestId: "r1" }])]);
    expect(after.sent).toBeUndefined();
  });

  it("keeps the run in progress when the history arrives during it", () => {
    const view = play([
      event({ type: "text", delta: "So far" }),
      { type: "loaded", conversation: "c1", detail: { history: [], questions: [] } },
    ]);
    expect(view.live).toEqual([{ kind: "text", text: "So far" }]);
  });

  it.each([true, false])(
    "joins finished live text to saved history (history first: %s)",
    (first) => {
      const history: HistoryItem[] = [
        { type: "agent", text: "One more moment.", entryId: "entry-1" },
      ];
      const loaded: ChatAction = {
        type: "loaded",
        conversation: "c1",
        detail: { history, questions: [] },
      };
      const saved = event({ type: "text_saved", entryId: "entry-1" });
      const view = play([
        event({ type: "text", delta: "One more moment." }),
        ...(first ? [loaded, saved] : [saved, loaded]),
        event({ type: "text", delta: "One more moment." }),
        event({ type: "text_saved", entryId: "entry-2" }),
      ]);
      expect(view.history).toEqual(history);
      expect(view.live).toEqual([{ kind: "text", text: "One more moment.", entryId: "entry-2" }]);
    },
  );

  it("drops the live prefix through a saved tool result and keeps newer activity", () => {
    const history: HistoryItem[] = [
      { type: "agent", text: "Let me check." },
      { type: "tool", callId: "first", tool: "query.run" },
      { type: "tool_result", callId: "first", ok: true },
    ];
    const view = play([
      event({ type: "text", delta: "Let me check." }),
      event({ type: "tool_start", callId: "first", tool: "query.run" }),
      event({ type: "tool_end", callId: "first", tool: "query.run", ok: true }),
      event({ type: "text", delta: "Checking another source." }),
      event({ type: "tool_start", callId: "second", tool: "query.run" }),
      { type: "loaded", conversation: "c1", detail: { history, questions: [] } },
      event({ type: "tool_end", callId: "second", tool: "query.run", ok: true }),
    ]);
    expect(view.live).toEqual([
      { kind: "text", text: "Checking another source." },
      { kind: "tool", callId: "second", tool: "query.run", state: "ok" },
    ]);
  });

  it("keeps a tool which is still running when another tool's result is saved", () => {
    const history: HistoryItem[] = [
      { type: "tool", callId: "first", tool: "query.run" },
      { type: "tool", callId: "second", tool: "query.run" },
      { type: "tool_result", callId: "second", ok: true },
    ];
    const view = play([
      event({ type: "tool_start", callId: "first", tool: "query.run" }),
      event({ type: "tool_start", callId: "second", tool: "query.run" }),
      { type: "loaded", conversation: "c1", detail: { history, questions: [] } },
      event({ type: "tool_end", callId: "first", tool: "query.run", ok: true }),
    ]);
    expect(view.live).toEqual([{ kind: "tool", callId: "first", tool: "query.run", state: "ok" }]);
  });

  it("drops a history and a failure that arrive for a conversation no longer shown", () => {
    const history = [{ type: "person" as const, text: "Revenue?" }];
    const view = play([
      { type: "reset", conversation: "c2" },
      { type: "loaded", conversation: "c1", detail: { history, questions: [] } },
      { type: "failed", conversation: "c1", message: "Can't reach Dipper's server." },
    ]);
    expect(view).toEqual({ ...EMPTY_VIEW, conversation: "c2" });
  });

  it("shows a new chat's failure, and its conversation once the first message makes one", () => {
    const made = play(
      [
        { type: "sent", submission: { message: { text: "Hi" }, requestId: "r1" } },
        { type: "began", conversation: "c3" },
      ],
      EMPTY_VIEW,
    );
    expect(made).toMatchObject({ conversation: "c3", sent: { message: { text: "Hi" } } });
    const failed = play([{ type: "failed", conversation: undefined, message: "No." }], EMPTY_VIEW);
    expect(failed.problem).toBe("No.");
  });

  it("starts the answer in flight again when the stream reconnects", () => {
    const view = play([
      event({ type: "text", delta: "Half an ans" }),
      { type: "connection", connected: true },
      event({ type: "text", delta: "Half an answer" }),
    ]);
    expect(view.live).toEqual([{ kind: "text", text: "Half an answer" }]);
  });

  it("opens and closes questions", () => {
    const asked = play([event({ type: "questions", id: "q1", kind: "ask", questions: QUESTIONS })]);
    expect(asked.questions).toEqual([{ id: "q1", kind: "ask", questions: QUESTIONS }]);
    const again = play(
      [event({ type: "questions", id: "q1", kind: "ask", questions: QUESTIONS })],
      asked,
    );
    expect(again.questions).toHaveLength(1);
    expect(
      play([event({ type: "questions_closed", id: "q1", by: "sam" })], asked).questions,
    ).toEqual([]);
  });

  it("keeps answered questions with the choices made until the history holds them", () => {
    const asked = play([
      { type: "reset", conversation: "c1" },
      event({ type: "questions", id: "q1", kind: "ask", questions: QUESTIONS }),
    ]);
    const answers = [{ question: 0, picked: ["Net revenue"] }];
    const answered = play([{ type: "answered", conversation: "c1", open: OPEN, answers }], asked);
    expect(answered.questions).toEqual([]);
    expect(answered.settled).toEqual([{ kind: "ask", questions: QUESTIONS, answers }]);
    const history = [
      { type: "answers" as const, sets: [{ kind: "ask" as const, questions: QUESTIONS, answers }] },
    ];
    const loaded = play(
      [{ type: "loaded", conversation: "c1", detail: { history, questions: [] } }],
      answered,
    );
    expect(loaded.settled).toEqual([]);
  });

  it("shows the answer when the stream closes the questions before the answer returns", () => {
    const asked = play([
      { type: "reset", conversation: "c1" },
      event({ type: "questions", id: "q1", kind: "ask", questions: QUESTIONS }),
    ]);
    const answers = [{ question: 0, picked: ["Net revenue"] }];
    const answered = play(
      [
        event({ type: "questions_closed", id: "q1", by: "sam" }),
        { type: "answered", conversation: "c1", open: OPEN, answers },
      ],
      asked,
    );
    expect(answered.questions).toEqual([]);
    expect(answered.settled).toEqual([{ kind: "ask", questions: QUESTIONS, answers }]);
  });

  it("shows retries, failures, and a stop at the turn limit", () => {
    const retrying = play([event({ type: "retry", attempt: 1, message: "Overloaded" })]);
    expect(retrying.retrying).toBe("Overloaded");
    const failed = play([event({ type: "error", message: "The AI model failed." })], retrying);
    expect(failed).toMatchObject({ problem: "The AI model failed.", retrying: undefined });
    const stopped = play([event({ type: "run_end", stopped: "turn_limit" })], failed);
    expect(stopped).toMatchObject({ running: false, stopped: "turn_limit" });
    expect(
      play([{ type: "failed", conversation: "c1", message: "Can't reach Dipper's server." }])
        .problem,
    ).toBe("Can't reach Dipper's server.");
  });

  it("keeps a run going and does not offer resend when changing a setting fails", () => {
    const view = play([
      { type: "sent", submission: { message: { text: "Revenue?" }, requestId: "r1" } },
      event({ type: "run_start" }),
      {
        type: "failed",
        conversation: "c1",
        message: "Couldn't change thinking level. Offline",
        operation: "setting",
      },
    ]);
    expect(view).toMatchObject({
      running: true,
      problem: "Couldn't change thinking level. Offline",
      canResend: false,
    });
  });
});

describe("a message sent while the agent works", () => {
  const working: ChatAction[] = [
    { type: "sent", submission: { message: { text: "Revenue by week?" }, requestId: "r1" } },
    event({ type: "run_start" }),
    event({ type: "text", delta: "Let me look." }),
  ];
  const fix = { text: "By month, not week." };
  const also = { text: "And orders." };
  const loaded = (history: HistoryItem[]): ChatAction => ({
    type: "loaded",
    conversation: "c1",
    detail: { history, questions: [] },
  });

  it("waits in order until the agent reads it, then joins the run where it was read", () => {
    const waiting = play([
      ...working,
      { type: "waiting", submission: { message: fix, requestId: "r2" } },
      { type: "waiting", submission: { message: also, requestId: "r3" } },
    ]);
    expect(waiting.waiting).toEqual([
      { message: fix, requestId: "r2" },
      { message: also, requestId: "r3" },
    ]);
    expect(waiting.sent).toEqual({ message: { text: "Revenue by week?" }, requestId: "r1" });
    const read = play(
      [
        // A message sent while idle is read too, and isn't one the view waits on.
        event({ type: "placed", requestId: "r1" }),
        event({ type: "placed", requestId: "r2" }),
        event({ type: "text", delta: "By month, then." }),
      ],
      waiting,
    );
    expect(read.waiting).toEqual([{ message: also, requestId: "r3" }]);
    expect(read.live).toEqual([
      { kind: "text", text: "Let me look." },
      { kind: "person", message: fix, requestId: "r2" },
      { kind: "text", text: "By month, then." },
    ]);
  });

  it("goes once it is taken back, as when the person stops the run", () => {
    const view = play([
      ...working,
      { type: "waiting", submission: { message: fix, requestId: "r2" } },
      event({ type: "withdrawn", requestId: "r2" }),
    ]);
    expect(view.waiting).toEqual([]);
    expect(view.live).toEqual([{ kind: "text", text: "Let me look." }]);
  });

  it("keeps an unread follow-up when loading history with the same words", () => {
    const view = play([
      ...working,
      { type: "waiting", submission: { message: fix, requestId: "r2" } },
      { type: "connection", connected: true },
      loaded([
        { type: "person", text: `Earlier question: ${fix.text}` },
        { type: "person", text: fix.text, requestId: "older" },
      ]),
    ]);
    expect(view.waiting).toEqual([{ message: fix, requestId: "r2" }]);
  });

  it("goes once the history holds it, and the run before it with it", () => {
    const history: HistoryItem[] = [
      { type: "person", text: "Revenue by week?", requestId: "r1" },
      { type: "agent", text: "Let me look." },
      { type: "person", text: fix.text, requestId: "r2" },
    ];
    // The agent read it as its run ended, and its next run began before the history arrived.
    const view = play([
      ...working,
      { type: "waiting", submission: { message: fix, requestId: "r2" } },
      { type: "waiting", submission: { message: also, requestId: "r3" } },
      event({ type: "run_end" }),
      event({ type: "placed", requestId: "r2" }),
      event({ type: "run_start" }),
      event({ type: "text", delta: "By month" }),
      loaded(history),
    ]);
    expect(view.waiting).toEqual([{ message: also, requestId: "r3" }]);
    expect(view.live).toEqual([{ kind: "text", text: "By month" }]);
    const stored = play(
      [loaded([...history, { type: "person", text: also.text, requestId: "r3" }])],
      view,
    );
    expect(stored.waiting).toEqual([]);
  });

  it("goes when its send fails, while the run goes on, and is what Try again sends", () => {
    const view = play([
      ...working,
      { type: "waiting", submission: { message: fix, requestId: "r2" } },
      { type: "failed", conversation: "c1", message: "No.", operation: "send", requestId: "r2" },
    ]);
    expect(view).toMatchObject({
      waiting: [],
      running: true,
      problem: "No.",
      canResend: true,
      unsent: fix,
    });
    const again = play([{ type: "waiting", submission: { message: fix, requestId: "r2" } }], view);
    expect(again).toMatchObject({
      waiting: [{ message: fix, requestId: "r2" }],
      problem: undefined,
    });
    expect(again.unsent).toBeUndefined();
  });
});

describe("eventOf", () => {
  it("reads known events and skips others", () => {
    expect(eventOf({ type: "text", delta: "Hi" })).toEqual({ type: "text", delta: "Hi" });
    expect(eventOf({ type: "run_end", usage: { costUsd: 0 } })).toEqual<{
      type: string;
      usage: { costUsd: number };
    }>({
      type: "run_end",
      usage: { costUsd: 0 },
    });
    expect(eventOf({ type: "cards", items: [] })).toBeUndefined();
    expect(eventOf("text")).toBeUndefined();
  });
});

describe("the runs Dipper waits on", () => {
  it("keeps them from the conversation it loaded, and none once they end", () => {
    const following = [{ kind: "run" as const, id: "run-1" }];
    const waiting = play([
      { type: "loaded", conversation: "c1", detail: { history: [], questions: [], following } },
    ]);
    expect(waiting.following).toEqual(following);
    const ended = play(
      [{ type: "loaded", conversation: "c1", detail: { history: [], questions: [] } }],
      waiting,
    );
    expect(ended.following).toBeUndefined();
  });
});
