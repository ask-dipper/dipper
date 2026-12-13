import type { DiscoveryActivity, HistoryItem } from "@dipper/agent/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { ActivityLine } from "./messages.tsx";
import { rowsOf, keyedRows } from "./rows.ts";
import { chatReducer, EMPTY_VIEW, type ChatView } from "./state.ts";

const discovery: DiscoveryActivity = { status: "preloaded", commands: ["load.list", "run.list"] };
const first: HistoryItem = {
  type: "person",
  text: "What loads are available?",
  requestId: "first",
};
const history: HistoryItem[] = [
  first,
  { type: "tool", callId: "read", tool: "load.list" },
  { type: "tool_result", callId: "read", ok: true },
  { type: "agent", text: "Two loads." },
  { type: "person", text: "What else?" },
  { type: "tool", callId: "second", tool: "app.list" },
  { type: "tool_result", callId: "second", ok: true },
];
const empty = { ...EMPTY_VIEW, conversation: "c" };

it("puts discovery first only in the expanded activity for the opening reply", () => {
  const view = chatReducer(empty, {
    type: "loaded",
    conversation: "c",
    detail: { discovery, history, questions: [] },
  });
  const rows = rowsOf(view).filter((row) => row.kind === "steps");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.discovery).toEqual(discovery);
  expect(rows[1]?.discovery).toBeUndefined();
  render(
    <>
      {rows.map((row) => (
        <ActivityLine key={row.steps[0]?.callId} {...row} />
      ))}
    </>,
  );
  expect(screen.queryByText(/preload/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View activity · 2 steps" }));
  const steps = screen.getAllByRole("listitem");
  expect(steps).toHaveLength(2);
  expect(steps[0]?.textContent).toContain("Preloaded 2 commands");
  expect(steps[0]?.textContent).toContain("load.list");
  expect(steps[0]?.textContent).toContain("run.list");
  expect(document.body.textContent).not.toMatch(/Jev|TypeSafe/i);
  expect(screen.getByRole("button", { name: "View activity · 1 step" })).toBeTruthy();
});

it("keeps one activity row as tools and overlapping history arrive, and clears it in a new chat", () => {
  const live = chatReducer(
    { ...empty, history: [first] },
    { type: "event", event: { type: "discovery", activity: discovery } },
  );
  const saved = chatReducer(live, {
    type: "loaded",
    conversation: "c",
    detail: { history, questions: [] },
  });
  const opening = (view: ChatView) =>
    keyedRows(rowsOf(view), view.conversation).filter(
      ({ row }) => row.kind === "steps" && row.discovery !== undefined,
    );
  expect(opening(live)).toHaveLength(1);
  expect(opening(saved)).toHaveLength(1);
  expect(opening(saved)[0]?.key).toBe(opening(live)[0]?.key);
  expect(chatReducer(saved, { type: "reset", conversation: "d" }).discovery).toBeUndefined();
});

const outcomes: [Exclude<DiscoveryActivity["status"], "preloaded">, string][] = [
  ["empty", "Found no matching commands to preload"],
  ["ranked", "Ranked commands without preloading them"],
  ["timeout", "Command preloading timed out"],
  ["unavailable", "Command preloading was unavailable"],
];
it.each(outcomes)("describes the %s result without claiming a preload", (status, line) => {
  render(<ActivityLine steps={[]} discovery={{ status }} />);
  fireEvent.click(screen.getByRole("button", { name: "View activity · 1 step" }));
  expect(screen.getByText(line)).toBeTruthy();
});
