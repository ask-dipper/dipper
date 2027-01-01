import { expect, it } from "bun:test";
import { rowsOf } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";

it("withdrawing text removes the partial without clearing a retry that Pi announced first", () => {
  const view = { ...EMPTY_VIEW, running: true, live: [{ kind: "text" as const, text: "Partial" }] };
  const withdraw = { type: "event", event: { type: "text_replace", text: "" } } as const;
  expect(chatReducer(view, withdraw).live).toEqual([]);
  const retry = chatReducer(view, {
    type: "event",
    event: { type: "retry", message: "terminated", attempt: 1 },
  });
  expect(chatReducer(retry, withdraw)).toEqual(retry);
});

it("a retry replaces the thinking line without showing the provider's own words", () => {
  const retry = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "retry", message: "503 provider error", attempt: 2 },
  });
  expect(rowsOf(retry)).toEqual([
    { kind: "progress", text: "The AI model is busy. Trying again…" },
  ]);
});

it("a final error removes the interrupted reply without offering to repeat an approved action", () => {
  const failed = chatReducer(
    { ...EMPTY_VIEW, running: true, asked: true, live: [{ kind: "text", text: "Partial" }] },
    { type: "event", event: { type: "error", message: "Connection lost." } },
  );
  const ended = chatReducer(failed, { type: "event", event: { type: "run_end" } });
  expect(ended.live).toEqual([]);
  expect(ended.problem).toBe("Connection lost.");
  expect(ended.running).toBe(false);
  expect(ended.canResend).toBe(false);
});
