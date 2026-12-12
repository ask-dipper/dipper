// The ask box's editor loads when an ask box first shows, not with the page (ask-box-lazy.tsx).
import { render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { AskBox } from "./ask-box-lazy.tsx";

test("an ask box shows its outline while the editor loads, then takes the keyboard", async () => {
  const { rerender } = render(
    <AskBox placeholder="Ask a question…" onSend={vi.fn()} focusOn="docked" />,
  );
  expect(screen.getByText("Ask a question…").tagName).toBe("P");
  expect(screen.queryByRole("textbox")).toBeNull();
  const box = await screen.findByRole(
    "textbox",
    { name: "Ask a question…" },
    // The editor's code is read from disk here, which takes longer than a second on a busy machine.
    { timeout: 4000 },
  );
  expect(screen.queryByText("Ask a question…")).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(box);
  });
  // A later draw keeps the same editor.
  rerender(<AskBox placeholder="Ask a question…" onSend={vi.fn()} focusOn="docked" />);
  expect(screen.getByRole("textbox", { name: "Ask a question…" })).toBe(box);
});
