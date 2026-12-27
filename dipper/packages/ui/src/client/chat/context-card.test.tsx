import type { HistoryItem } from "@dipper/agent/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { ContextCard } from "./context-card.tsx";
import { ActivityLine } from "./messages.tsx";
import { historyRows } from "./rows.ts";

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
    {
      kind: "note" as const,
      id: "n1",
      revision: "r1",
      author: "sam@acme.com",
      date: "2026-06-12T15:04:00.000Z",
      corrected: true as const,
    },
    { kind: "note" as const, id: "n2", revision: "r2", author: "[email]", date: "2026-06-15" },
  ],
};

it("lists what the agent read, and opens to its words", () => {
  render(<ContextCard context={CONTEXT} />);
  expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
    "Event: Outage, added by maya@acme.com · Jun 11, 2026",
    "Note by sam@acme.com · Jun 12, 2026 · corrected since",
    "Note · Jun 15, 2026",
  ]);
  expect(screen.getByText(/left out or shortened/u)).toBeDefined();
  expect(screen.queryByText(CONTEXT.text)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "What it says" }));
  expect(screen.getByText(CONTEXT.text)).toBeDefined();
});

it("keeps what each call read under the reply's activity", async () => {
  const history: HistoryItem[] = [
    { type: "tool", callId: "a", tool: "context.assemble" },
    { type: "tool_result", callId: "a", ok: true, context: CONTEXT },
  ];
  const [row] = historyRows(history, "c");
  if (row?.kind !== "steps") {
    throw new Error("Expected the activity.");
  }
  render(<ActivityLine {...row} />);
  expect(screen.queryByText("What Dipper read")).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /View activity/u }));
    await import("./context-card.tsx");
  });
  expect(await screen.findByText("What Dipper read")).toBeDefined();
});
