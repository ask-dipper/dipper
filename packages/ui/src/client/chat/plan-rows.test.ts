// Where the agent's plan sits among the chat's rows (concept/chat.md#plans): once, in the newest
// reply that changed it, and never as a step under "View activity".
import { expect, it } from "bun:test";
import { rowsOf, type Row } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";
import type { HistoryItem, Plan, PlanStatus } from "@dipper/agent/browser";

const plan = (...statuses: PlanStatus[]): Plan => ({
  title: "Bring in your Klaviyo data",
  steps: statuses.map((status, index) => ({ text: `Step ${String(index + 1)}`, status })),
});

const call = (callId: string, shown: Plan): HistoryItem[] => [
  { type: "tool", callId, tool: "plan" },
  { type: "tool_result", callId, ok: true, plan: shown },
];

const kinds = (rows: readonly Row[]): string[] => rows.map((row) => row.kind);
const firstStatus = (view: typeof EMPTY_VIEW) =>
  rowsOf(view).find((row) => row.kind === "plan")?.plan.steps[0]?.status;

it("shows a plan as its own row, and not as a step", () => {
  const first = plan("running", "pending", "pending");
  const rows = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "person", text: "Bring in Klaviyo" },
      ...call("a", first),
      { type: "tool", callId: "b", tool: "source.list" },
      { type: "tool_result", callId: "b", ok: true },
    ],
  });
  expect(rows).toEqual([
    { kind: "person", text: "Bring in Klaviyo" },
    { kind: "plan", callId: "a", plan: first },
    { kind: "steps", steps: [{ callId: "b", tool: "source.list", ok: true }] },
  ]);
});

it("rolls up activity across plan updates, while the reply is live and after reload", () => {
  const shown = plan("running", "pending", "pending");
  const events = [
    { type: "run_start" },
    { type: "tool_start", callId: "a", tool: "discover" },
    { type: "tool_end", callId: "a", tool: "discover", ok: true },
    { type: "tool_start", callId: "p", tool: "plan" },
    { type: "tool_end", callId: "p", tool: "plan", ok: true, plan: shown },
    { type: "tool_start", callId: "b", tool: "query.run" },
    { type: "tool_end", callId: "b", tool: "query.run", ok: false },
    { type: "tool_start", callId: "c", tool: "query.run" },
  ] as const;
  const view = events.reduce(
    (before, event) => chatReducer(before, { type: "event", event }),
    EMPTY_VIEW,
  );
  const stored = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "tool", callId: "a", tool: "discover" },
      { type: "tool_result", callId: "a", ok: true },
      ...call("p", shown),
      { type: "tool", callId: "b", tool: "query.run" },
      { type: "tool_result", callId: "b", ok: false },
    ],
  });
  expect(rowsOf(view)).toEqual([...stored, { kind: "progress", text: "Querying the data…" }]);
  expect(stored).toEqual([
    {
      kind: "steps",
      steps: [
        { callId: "a", tool: "discover", ok: true },
        { callId: "b", tool: "query.run", ok: false },
      ],
    },
    { kind: "plan", callId: "p", plan: shown },
  ]);
});

it("updates the plan in place while the agent is on the same reply", () => {
  const later = plan("done", "running", "pending");
  const rows = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "person", text: "Bring in Klaviyo" },
      ...call("a", plan("running", "pending", "pending")),
      { type: "agent", text: "Connected." },
      ...call("b", later),
    ],
  });
  expect(rows).toEqual([
    { kind: "person", text: "Bring in Klaviyo" },
    { kind: "plan", callId: "b", plan: later },
    { kind: "answer", text: "Connected.", streaming: false },
  ]);
});

it("moves the plan down to the newest reply that changed it", () => {
  const rows = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "person", text: "Bring in Klaviyo" },
      ...call("a", plan("done", "waiting", "pending")),
      { type: "agent", text: "I need your key." },
      { type: "person", text: "Done, it's in." },
      ...call("b", plan("done", "done", "running")),
      { type: "agent", text: "Loading now." },
    ],
  });
  expect(kinds(rows)).toEqual(["person", "answer", "person", "plan", "answer"]);
});

it("leaves a finished plan where it finished, and starts the next one as new", () => {
  const rows = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "person", text: "Bring in Klaviyo" },
      ...call("a", plan("done", "done", "done")),
      { type: "agent", text: "All in." },
      { type: "person", text: "Now Gorgias" },
      ...call("b", plan("running", "pending", "pending")),
    ],
  });
  expect(kinds(rows)).toEqual(["person", "plan", "answer", "person", "plan"]);
});

it("keeps a step in progress until its question appears, even if the run ends first", () => {
  const view = {
    ...EMPTY_VIEW,
    history: [
      { type: "person", text: "Build a report" } satisfies HistoryItem,
      ...call("p", plan("waiting", "pending", "pending")),
    ],
  };
  const open = chatReducer(view, {
    type: "event",
    event: {
      type: "questions",
      id: "q",
      kind: "ask",
      questions: [{ header: "Audience", question: "Who will use it?", options: [] }],
    },
  });
  expect(firstStatus({ ...view, running: true })).toBe("running");
  expect(firstStatus(view)).toBe("pending");
  expect(firstStatus({ ...open, running: true })).toBe("waiting");
  expect(firstStatus(open)).toBe("waiting");
});

it("waits for a question written as a reply to finish streaming", () => {
  const view = {
    ...EMPTY_VIEW,
    history: call("p", plan("waiting", "pending", "pending")),
    live: [{ kind: "text" as const, text: "Who will use the report?" }],
  };
  expect(firstStatus({ ...view, running: true })).toBe("running");
  expect(firstStatus(view)).toBe("waiting");
});

it("shows the plan of the run in progress as soon as its call ends", () => {
  const shown = plan("running", "pending", "pending");
  const events = [
    { type: "run_start" },
    { type: "tool_start", callId: "a", tool: "plan" },
    { type: "tool_end", callId: "a", tool: "plan", ok: true, plan: shown },
  ] as const;
  const view = events.reduce(
    (before, event) => chatReducer(before, { type: "event", event }),
    EMPTY_VIEW,
  );
  expect(rowsOf(view)).toEqual([
    { kind: "plan", callId: "a", plan: shown },
    { kind: "progress", text: "Thinking…" },
  ]);
});
