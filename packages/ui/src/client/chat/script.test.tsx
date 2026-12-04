// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ActivityLine } from "./messages.tsx";
import { rowsOf } from "./rows.ts";
import { ScriptCard } from "./script.tsx";
import { chatReducer, EMPTY_VIEW } from "./state.ts";
import type { Script } from "@dipper/agent/browser";

const script: Script = {
  code: "import dipper\nprint('rows: 2')\ndipper.answer('Orders grow about 3% a month.')",
  result: {
    label: "Analysis",
    printed: "rows: 2\n",
    answer: "Orders grow about 3% a month.",
    table: {
      columns: [{ name: "month", title: "month", type: "string" }],
      rows: [{ month: "2025-01" }, { month: "2025-02" }],
    },
    calls: [
      { command: "query.run", ok: true },
      { command: "app.create", ok: false },
    ],
    ms: 2_340,
  },
};

it("shows the answer as Analysis, and the script behind it for whoever opens it", () => {
  render(<ScriptCard script={script} />);
  const card = screen.getByRole("region", { name: "Analysis from a script" });
  expect(screen.getByText("Orders grow about 3% a month.")).toBeTruthy();
  expect(card.textContent).not.toContain("import dipper");
  const open = screen.getByRole("button", { name: "The script" });
  fireEvent.click(open);
  expect(open.getAttribute("aria-expanded")).toBe("true");
  expect(card.textContent).toContain("print('rows: 2')");
  expect(screen.getByText("rows: 2")).toBeTruthy();
  expect(screen.getByText("Ran in 2.3 s · 2 commands · 1 failed")).toBeTruthy();
});

it("keeps a code run through live events and restored history, under View activity", async () => {
  const started = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "tool_start", tool: "code.run", callId: "c" },
  });
  const ended = chatReducer(started, {
    type: "event",
    event: { type: "tool_end", tool: "code.run", callId: "c", ok: true, script },
  });
  const step = { callId: "c", tool: "code.run", ok: true };
  expect(rowsOf(ended)).toContainEqual({ kind: "steps", steps: [step], scripts: [script] });
  const restored = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "tool", callId: "c", tool: "code.run" },
      { type: "tool_result", callId: "c", ok: true, script },
    ],
  });
  expect(restored).toEqual([{ kind: "steps", steps: [step], scripts: [script] }]);
  const history = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "person", text: "How are orders growing?" },
      { type: "tool", callId: "a", tool: "discover" },
      { type: "tool_result", callId: "a", ok: true },
      { type: "agent", text: "I’ll check the monthly trend." },
      { type: "tool", callId: "c", tool: "code.run" },
      { type: "tool_result", callId: "c", ok: true, script },
      { type: "person", text: "And revenue?" },
      { type: "tool", callId: "b", tool: "query.run" },
      { type: "tool_result", callId: "b", ok: true },
    ],
  });
  render(
    history.map((row) =>
      row.kind === "steps" ? <ActivityLine key={row.steps[0]?.callId} {...row} /> : null,
    ),
  );
  expect(screen.getAllByRole("button", { name: /View activity/ })).toHaveLength(2);
  expect(screen.queryByText("Orders grow about 3% a month.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View activity · 2 steps" }));
  expect(screen.getByText("Ran a script")).toBeTruthy();
  expect(await screen.findByText("Orders grow about 3% a month.")).toBeTruthy();
});
