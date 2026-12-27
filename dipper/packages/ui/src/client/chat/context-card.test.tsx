import type { HistoryItem } from "@dipper/agent/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { ContextCard } from "./context-card.tsx";
import { ChatPanel } from "./panel.tsx";
import { EMPTY_VIEW } from "./state.ts";

const CONTEXT = {
  text: "> Checkout was down.",
  more: true,
  sources: [
    {
      kind: "event" as const,
      id: "e",
      label: "Outage",
      author: "maya@acme.com",
      date: "2026-06-11",
    },
    { kind: "event" as const, id: "s", label: "Sale", author: "[email]", date: "2026-06-09" },
    {
      kind: "note" as const,
      id: "n1",
      revision: "r1",
      author: "sam@acme.com",
      date: "2026-06-12T15:04:00.000Z",
      replaced: true as const,
      corrected: true as const,
    },
    { kind: "note" as const, id: "n2", revision: "r2", author: "[email]", date: "2026-06-15" },
  ],
};

it("lists what the agent read, and opens to its words", () => {
  render(<ContextCard context={CONTEXT} />);
  expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
    "Event: Outage · added by maya@acme.com, Jun 11, 2026",
    "Event: Sale · added Jun 9, 2026",
    "Note by sam@acme.com · Jun 12, 2026 · replaced since · corrected since",
    "Note · Jun 15, 2026",
  ]);
  expect(screen.getByText(/left out or shortened/u)).toBeDefined();
  expect(screen.queryByText(CONTEXT.text)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "What it says" }));
  expect(screen.getByText(CONTEXT.text)).toBeDefined();
});

const STEP = { callId: "a", tool: "context.assemble" };

it.each(["saved", "live"])("shows what a %s reply read in the chat panel", async (kind) => {
  const asked: HistoryItem = { type: "person", text: "Why did orders dip?" };
  const saved: HistoryItem[] = [
    { type: "tool", ...STEP },
    { type: "tool_result", callId: "a", ok: true, context: CONTEXT },
  ];
  const view = {
    ...EMPTY_VIEW,
    conversation: "c1",
    history: kind === "saved" ? [asked, ...saved] : [asked],
    live:
      kind === "live" ? [{ kind: "tool", ...STEP, state: "ok", context: CONTEXT } as const] : [],
  };
  const chat = sampleChatController({ current: "c1", view, retry: () => undefined });
  render(<ChatPanel api={fakeChatApi()} chat={chat} onClose={() => undefined} />);
  const activity = await screen.findByRole("button", { name: /View activity/u });
  expect(screen.queryByText("What Dipper read")).toBeNull();
  await act(async () => {
    fireEvent.click(activity);
    await import("./context-card.tsx");
  });
  expect(await screen.findAllByText("What Dipper read")).toHaveLength(1);
});
