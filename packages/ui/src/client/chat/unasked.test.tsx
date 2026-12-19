// A change Dipper made without asking first, in Auto or Approve all, is marked on its
// step: a lightning bolt beside "View activity", and the change named in the opened list
// (concept/chat.md, concept/commands.md).
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { ActivityLine } from "./messages.tsx";
import { chatReducer, EMPTY_VIEW, type ChatAction } from "./state.ts";

const TEXT = "Ran without asking: Rename Weekly sales";
const MARK = "Ran without asking";

it("marks the step of a live run that Dipper didn't ask about", () => {
  const actions: ChatAction[] = [
    { type: "event", event: { type: "run_start" } },
    { type: "event", event: { type: "tool_start", callId: "a", tool: "app.get" } },
    { type: "event", event: { type: "tool_start", callId: "b", tool: "app.set" } },
    { type: "event", event: { type: "unasked", callId: "b", text: TEXT } },
    { type: "event", event: { type: "tool_end", callId: "b", tool: "app.set", ok: true } },
  ];
  const view = actions.reduce(chatReducer, { ...EMPTY_VIEW, conversation: "c1" });
  expect(view.live).toEqual([
    { kind: "tool", callId: "a", tool: "app.get", state: "running" },
    { kind: "tool", callId: "b", tool: "app.set", state: "ok", unasked: TEXT },
  ]);
});

it("marks a step whose mark arrives before the step does", () => {
  const actions: ChatAction[] = [
    { type: "event", event: { type: "run_start" } },
    { type: "event", event: { type: "unasked", callId: "b", text: TEXT } },
    { type: "event", event: { type: "tool_start", callId: "b", tool: "app.set" } },
  ];
  const view = actions.reduce(chatReducer, { ...EMPTY_VIEW, conversation: "c1" });
  expect(view.live).toEqual([
    { kind: "tool", callId: "b", tool: "app.set", state: "running", unasked: TEXT },
  ]);
});

it("shows the bolt beside View activity, and names the change once opened", () => {
  render(
    <ActivityLine
      steps={[
        { callId: "a", tool: "app.get", ok: true },
        { callId: "b", tool: "app.set", ok: true, unasked: TEXT },
      ]}
    />,
  );
  const button = screen.getByRole("button", { name: `View activity · 2 steps ${MARK}` });
  expect(screen.queryByText(TEXT)).toBeNull();
  fireEvent.click(button);
  expect(screen.getByText(TEXT)).toBeTruthy();
});

it("shows no bolt when every write was asked about", () => {
  render(<ActivityLine steps={[{ callId: "a", tool: "app.set", ok: true }]} />);
  expect(screen.getByRole("button", { name: "View activity · 1 step" })).toBeTruthy();
  expect(screen.queryByText(MARK)).toBeNull();
});

it("marks a reply that mixes both modes once, with a neutral tooltip, and names each change", () => {
  const all = "Ran in Approve all: Archive Returns";
  render(
    <ActivityLine
      steps={[
        { callId: "a", tool: "app.set", ok: true, unasked: TEXT },
        { callId: "b", tool: "app.set", ok: true, unasked: all },
      ]}
    />,
  );
  const button = screen.getByRole("button", { name: `View activity · 2 steps ${MARK}` });
  expect(screen.getAllByTitle("Ran without asking")).toHaveLength(1);
  expect(button.textContent).not.toMatch(/because you asked|Approve all/);
  fireEvent.click(button);
  expect(screen.getByText(TEXT)).toBeTruthy();
  expect(screen.getByText(all)).toBeTruthy();
});

it("shows a step kept before modes, whose line was Auto's, as it was", () => {
  const actions: ChatAction[] = [
    {
      type: "loaded",
      conversation: "c1",
      detail: {
        history: [{ type: "tool", callId: "b", tool: "app.set", unasked: TEXT }],
        questions: [],
      },
    },
  ];
  const view = actions.reduce(chatReducer, { ...EMPTY_VIEW, conversation: "c1" });
  expect(view.history).toEqual([{ type: "tool", callId: "b", tool: "app.set", unasked: TEXT }]);
});

it("names a change made in Approve all as one", () => {
  const text = "Ran in Approve all: Rename Weekly sales";
  render(<ActivityLine steps={[{ callId: "a", tool: "app.set", ok: true, unasked: text }]} />);
  fireEvent.click(screen.getByRole("button", { name: `View activity · 1 step ${MARK}` }));
  expect(screen.getByText(text)).toBeTruthy();
});
