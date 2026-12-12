// The rows the chat draws for a conversation's history and the run in progress.
import { describe, expect, it } from "bun:test";
import { keyedRows, ratedRows, replyPlaces, rowsOf } from "./rows.ts";
import { EMPTY_VIEW } from "./state.ts";

describe("rowsOf", () => {
  it("folds the commands an answer ran into one line, with their results", () => {
    const rows = rowsOf({
      ...EMPTY_VIEW,
      history: [
        { type: "person", text: "Revenue?" },
        { type: "tool", callId: "a", tool: "discover" },
        { type: "tool_result", callId: "a", ok: true },
        { type: "tool", callId: "b", tool: "query.run" },
        { type: "tool_result", callId: "b", ok: false },
        { type: "agent", text: "It was $41,200." },
      ],
    });
    expect(rows).toEqual([
      { kind: "person", text: "Revenue?" },
      {
        kind: "steps",
        steps: [
          { callId: "a", tool: "discover", ok: true },
          { callId: "b", tool: "query.run", ok: false },
        ],
      },
      { kind: "answer", text: "It was $41,200.", streaming: false },
    ]);
  });

  it("shows a screenshot the agent took after its step, stored or live, from the server", () => {
    const image = { ref: "e/2.0", mimeType: "image/jpeg" };
    const src = "/api/chat/conversations/c%201/images/e%2F2.0";
    const stored = rowsOf({
      ...EMPTY_VIEW,
      conversation: "c 1",
      history: [
        { type: "tool", callId: "a", tool: "view.screenshot" },
        { type: "tool_result", callId: "a", ok: true, image },
      ],
    });
    const live = rowsOf({
      ...EMPTY_VIEW,
      conversation: "c 1",
      live: [{ kind: "tool", callId: "a", tool: "view.screenshot", state: "ok", image }],
    });
    for (const rows of [stored, live]) {
      expect(rows).toEqual([
        { kind: "steps", steps: [{ callId: "a", tool: "view.screenshot", ok: true }] },
        { kind: "screenshot", callId: "a", src },
      ]);
    }
  });

  it("shows answered questions from the history, then ones just answered", () => {
    const set = {
      kind: "ask" as const,
      questions: [{ header: "Revenue", question: "Which revenue?", options: [] }],
      answers: [{ question: 0, picked: ["Net revenue"] }],
    };
    const rows = rowsOf({
      ...EMPTY_VIEW,
      history: [
        { type: "person", text: "Revenue?" },
        { type: "answers", sets: [set] },
      ],
      settled: [set],
    });
    expect(rows).toEqual([
      { kind: "person", text: "Revenue?" },
      { kind: "answers", sets: [set] },
      { kind: "answers", sets: [set] },
    ]);
  });

  it("shows Dipper's line when a run ended, and the agent's reply after it as a new reply", () => {
    const history = [
      { type: "person" as const, text: "Load the orders." },
      { type: "agent" as const, text: "Started the load." },
      { type: "dipper" as const, text: "Run of shop orders failed." },
      { type: "agent" as const, text: "It failed, so I'll look at why." },
    ];
    const rows = rowsOf({ ...EMPTY_VIEW, history });
    expect(rows).toEqual([
      { kind: "person", text: "Load the orders." },
      { kind: "answer", text: "Started the load.", streaming: false },
      { kind: "dipper", text: "Run of shop orders failed." },
      { kind: "answer", text: "It failed, so I'll look at why.", streaming: false },
    ]);
    expect([...replyPlaces(rows).keys()]).toEqual([3]);
    expect([...ratedRows(rows, false).keys()]).toEqual([1, 3]);
  });

  it("draws routine run dividers separately from unrun Dipper notes and isolates replies", () => {
    const history = [
      {
        type: "dipper" as const,
        text: "Nov 19 · 9:00 AM · Nothing new",
        at: "2026-11-19T14:00:00.000Z",
        quiet: true,
      },
      { type: "tool" as const, callId: "q1", tool: "query.run" },
      { type: "tool_result" as const, callId: "q1", ok: true },
      { type: "agent" as const, text: "All metrics steady." },
      {
        type: "dipper" as const,
        text: "Friday, Nov 20 · 9:00 AM",
        at: "2026-11-20T14:00:00.000Z",
      },
      { type: "agent" as const, text: "Revenue jumped 14%." },
      {
        type: "dipper" as const,
        text: "Monday, Nov 23 · 9:00 AM — paused: Failed 2 times in a row.",
      },
    ];
    const rows = rowsOf({ ...EMPTY_VIEW, history });
    expect(rows).toEqual([
      {
        kind: "divider",
        text: "Nov 19 · 9:00 AM · Nothing new",
        at: "2026-11-19T14:00:00.000Z",
        quiet: true,
      },
      { kind: "steps", steps: [{ callId: "q1", tool: "query.run", ok: true }] },
      { kind: "answer", text: "All metrics steady.", streaming: false },
      { kind: "divider", text: "Friday, Nov 20 · 9:00 AM", at: "2026-11-20T14:00:00.000Z" },
      { kind: "answer", text: "Revenue jumped 14%.", streaming: false },
      { kind: "dipper", text: "Monday, Nov 23 · 9:00 AM — paused: Failed 2 times in a row." },
    ]);
    // Both scheduled run replies keep their conversation-wide answer indices (0 and 1).
    expect([...ratedRows(rows, false)]).toEqual([
      [2, 0],
      [4, 1],
    ]);
    // After the unrun pause note starts a boundary, earlier replies have no active pointer place.
    expect([...replyPlaces(rows)]).toEqual([]);
  });

  it("draws a stored message's images from the server and an unsent one's from the page", () => {
    const rows = rowsOf({
      ...EMPTY_VIEW,
      conversation: "c 1",
      history: [{ type: "person", text: "", images: [{ ref: "e/1.0", mimeType: "image/png" }] }],
      sent: {
        message: { text: "And this?", images: [{ mimeType: "image/jpeg", base64: "AAAA" }] },
        requestId: "r1",
      },
    });
    expect(rows).toEqual([
      { kind: "person", text: "", images: ["/api/chat/conversations/c%201/images/e%2F1.0"] },
      {
        kind: "person",
        text: "And this?",
        requestId: "r1",
        images: ["data:image/jpeg;base64,AAAA"],
      },
    ]);
  });

  it("shows the command running as one progress line", () => {
    const rows = rowsOf({
      ...EMPTY_VIEW,
      sent: { message: { text: "Revenue?" }, requestId: "r1" },
      running: true,
      live: [
        { kind: "tool", callId: "a", tool: "discover", state: "ok" },
        { kind: "tool", callId: "b", tool: "query.run", state: "running" },
      ],
    });
    expect(rows).toEqual([
      { kind: "person", text: "Revenue?", requestId: "r1" },
      { kind: "steps", steps: [{ callId: "a", tool: "discover", ok: true }] },
      { kind: "progress", text: "Querying the data…" },
    ]);
  });

  it("streams the answer once it starts, with no progress line under it", () => {
    expect(
      rowsOf({ ...EMPTY_VIEW, running: true, live: [{ kind: "text", text: "Net rev" }] }),
    ).toEqual([{ kind: "answer", text: "Net rev", streaming: true }]);
  });
});

describe("the runs Dipper waits on", () => {
  const following = [{ kind: "run" as const, id: "run-1" }];
  const history = [
    { type: "person" as const, text: "Load the orders." },
    { type: "agent" as const, text: "Started the load." },
  ];

  it("shows them last while the agent isn't working", () => {
    const rows = rowsOf({ ...EMPTY_VIEW, history, following });
    expect(rows.at(-1)).toEqual({ kind: "waiting", runs: following });
  });

  it("shows the working line instead while the agent works", () => {
    const rows = rowsOf({ ...EMPTY_VIEW, history, following, running: true });
    expect(rows.some((row) => row.kind === "waiting")).toBe(false);
    expect(rows.at(-1)?.kind).toBe("progress");
  });

  it("shows nothing when Dipper follows no run", () => {
    expect(rowsOf({ ...EMPTY_VIEW, history }).some((row) => row.kind === "waiting")).toBe(false);
    expect(
      rowsOf({ ...EMPTY_VIEW, history, following: [] }).some((row) => row.kind === "waiting"),
    ).toBe(false);
  });

  it("shows them even when a plan's step shows the same run", () => {
    const plan = {
      title: "Load orders",
      steps: [
        { text: "Connect", status: "done" as const },
        { text: "Load orders", status: "running" as const, run: "run-1" },
        { text: "Build a table", status: "pending" as const },
      ],
    };
    const rows = rowsOf({
      ...EMPTY_VIEW,
      following,
      history: [
        ...history.slice(0, 1),
        { type: "tool", callId: "p", tool: "plan" },
        { type: "tool_result", callId: "p", ok: true, plan },
        ...history.slice(1),
      ],
    });
    expect(rows.some((row) => row.kind === "plan")).toBe(true);
    expect(rows.at(-1)).toEqual({ kind: "waiting", runs: following });
  });
});

describe("a message sent while the agent works", () => {
  const fix = { text: "By month, not week." };
  const working = {
    ...EMPTY_VIEW,
    sent: { message: { text: "Revenue by week?" }, requestId: "r1" },
    running: true,
    live: [
      { kind: "text" as const, text: "Let me look." },
      { kind: "tool" as const, callId: "a", tool: "query.run", state: "running" as const },
    ],
  };

  it("waits last, below the reply in progress and its progress line, until the agent reads it", () => {
    expect(rowsOf({ ...working, waiting: [{ message: fix, requestId: "r2" }] })).toEqual([
      { kind: "person", text: "Revenue by week?", requestId: "r1" },
      { kind: "answer", text: "Let me look.", streaming: true },
      { kind: "progress", text: "Querying the data…" },
      { kind: "person", text: "By month, not week.", waiting: "r2", requestId: "r2" },
    ]);
  });

  it("sits where the agent read it once it has, with the agent's work below it", () => {
    const rows = rowsOf({
      ...working,
      live: [
        { kind: "text", text: "Let me look." },
        { kind: "tool", callId: "a", tool: "query.run", state: "ok" },
        { kind: "person", message: fix, requestId: "r2" },
        { kind: "text", text: "By month, then." },
      ],
    });
    expect(rows).toEqual([
      { kind: "person", text: "Revenue by week?", requestId: "r1" },
      { kind: "answer", text: "Let me look.", streaming: true },
      { kind: "steps", steps: [{ callId: "a", tool: "query.run", ok: true }] },
      { kind: "person", text: "By month, not week.", requestId: "r2" },
      { kind: "answer", text: "By month, then.", streaming: true },
    ]);
  });

  it("keeps a follow-up's key as it goes from waiting to live to saved", () => {
    const submission = { message: fix, requestId: "r2" };
    const key = (view: typeof EMPTY_VIEW) =>
      keyedRows(rowsOf(view), "chat").find(
        ({ row }) => row.kind === "person" && row.text === fix.text,
      )?.key;
    const waiting = key({ ...working, waiting: [submission] });
    expect(waiting).toBeDefined();
    expect(key({ ...working, live: [...working.live, { kind: "person", ...submission }] })).toBe(
      waiting,
    );
    expect(
      key({ ...EMPTY_VIEW, history: [{ type: "person", text: fix.text, requestId: "r2" }] }),
    ).toBe(waiting);
  });

  it("doesn't end the reply in progress while it waits", () => {
    const rows = rowsOf({
      ...EMPTY_VIEW,
      history: [
        { type: "person", text: "Revenue by week?" },
        { type: "agent", text: "Let me look." },
      ],
      running: true,
      waiting: [{ message: fix, requestId: "r2" }],
    });
    expect(rows.at(-1)).toEqual({ kind: "person", text: fix.text, waiting: "r2", requestId: "r2" });
    expect([...ratedRows(rows, true)]).toEqual([]);
    expect(replyPlaces(rows)).toEqual(new Map([[1, 0]]));
  });
});

it("joins a saved tool start to its live completion in one activity row", () => {
  const rows = rowsOf({
    ...EMPTY_VIEW,
    history: [{ type: "tool", callId: "a", tool: "query.run" }],
    live: [{ kind: "tool", callId: "a", tool: "query.run", state: "ok" }],
    running: true,
  });
  expect(rows.filter((row) => row.kind === "steps")).toEqual([
    { kind: "steps", steps: [{ callId: "a", tool: "query.run", ok: true }] },
  ]);
});

describe("ratedRows", () => {
  const history = [
    { type: "person" as const, text: "Revenue?" },
    { type: "agent" as const, text: "Let me look." },
    { type: "tool" as const, callId: "a", tool: "query.run" },
    { type: "tool_result" as const, callId: "a", ok: true },
    { type: "agent" as const, text: "It was $41,200." },
    { type: "person" as const, text: "And orders?" },
    { type: "agent" as const, text: "There were 312." },
  ];

  it("names each finished reply's last answer, by its place among the conversation's answers", () => {
    const rows = rowsOf({ ...EMPTY_VIEW, history });
    // Rows: person, answer 0, steps, answer 1, person, answer 2.
    expect([...ratedRows(rows, false)]).toEqual([
      [3, 1],
      [5, 2],
    ]);
  });

  it("leaves out the reply still being written", () => {
    const view = {
      ...EMPTY_VIEW,
      history: history.slice(0, 6),
      running: true,
      live: [{ kind: "text" as const, text: "There were" }],
    };
    expect([...ratedRows(rowsOf(view), true)]).toEqual([[3, 1]]);
    expect([...ratedRows(rowsOf({ ...view, running: false }), false)]).toEqual([
      [3, 1],
      [5, 2],
    ]);
  });
});

describe("replyPlaces", () => {
  it("numbers the answers of the newest reply, and none before it", () => {
    const rows = rowsOf({
      ...EMPTY_VIEW,
      history: [
        { type: "person", text: "Revenue?" },
        { type: "agent", text: "It was $41,200." },
        { type: "person", text: "By week?" },
        { type: "agent", text: "Let me look." },
        { type: "tool", callId: "a", tool: "query.run" },
        { type: "tool_result", callId: "a", ok: true },
        { type: "agent", text: "It dips in week 3." },
      ],
    });
    expect(replyPlaces(rows)).toEqual(
      new Map([
        [3, 0],
        [5, 1],
      ]),
    );
  });
});
