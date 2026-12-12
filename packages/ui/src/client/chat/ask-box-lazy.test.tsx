// The ask box's editor loads when an ask box first shows, not with the page (ask-box-lazy.tsx).
import { render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { AskBox } from "./ask-box-lazy.tsx";

test("an ask box shows its outline while the editor loads, then takes the keyboard", async () => {
  const { rerender } = render(
    <AskBox placeholder="Ask a question…" onSend={vi.fn()} focusOn="docked" />,
  );
  expect(screen.getByText("Ask a question…")).toBeDefined();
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
  typeIn(box, "Which orders?");
  rerender(<AskBox placeholder="Ask a question…" onSend={vi.fn()} focusOn="docked" />);
  const current = screen.getByRole("textbox", { name: "Ask a question…" });
  expect(current.textContent).toBe("Which orders?");
  expect(document.activeElement).toBe(current);
});
