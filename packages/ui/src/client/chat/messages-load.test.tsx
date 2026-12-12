// The Markdown renderer loads with the first answer, not with the page (messages.tsx).
import { render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";
import { AgentAnswer } from "./messages.tsx";

test("an answer shows plain text while the renderer loads, then draws its Markdown", async () => {
  const text =
    "[Net revenue](metric:sales.net_revenue) was **$41,200** (see `[Sales](app:sales)`).";
  const { rerender } = render(<AgentAnswer text={text} />);
  const answer = screen.getByRole("article");
  expect(answer.textContent).toBe("Net revenue was **$41,200** (see `[Sales](app:sales)`).");
  // Saved answers can mount together before the parser knows where indented code starts.
  const tag = "[Sales](app:sales)";
  const other = render(<AgentAnswer text={`Example:\n\n    ${tag}`} />);
  const number = await screen.findByText("$41,200");
  expect(number.tagName).toBe("SPAN");
  expect(answer.textContent).toBe("Net revenue was $41,200 (see [Sales](app:sales)).");
  await waitFor(() => {
    expect(other.container.querySelector("code")?.textContent.trim()).toBe(tag);
  });
  rerender(<AgentAnswer text={text} newest />);
  expect(screen.getByText("$41,200")).toBe(number);
});
