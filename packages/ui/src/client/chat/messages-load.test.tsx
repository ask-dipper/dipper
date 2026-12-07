// @vitest-environment happy-dom
// The Markdown renderer loads with the first answer, not with the page (messages.tsx).
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { AgentAnswer } from "./messages.tsx";

test("an answer shows plain text while the renderer loads, then draws its Markdown", async () => {
  const text =
    "[Net revenue](metric:sales.net_revenue) was **$41,200** (see `[Sales](app:sales)`).";
  const { rerender } = render(<AgentAnswer text={text} />);
  const answer = screen.getByRole("article");
  expect(answer.textContent).toBe("Net revenue was **$41,200** (see `[Sales](app:sales)`).");
  const number = await screen.findByText("$41,200");
  expect(number.tagName).toBe("SPAN");
  expect(answer.textContent).toBe("Net revenue was $41,200 (see [Sales](app:sales)).");
  rerender(<AgentAnswer text={text} newest />);
  expect(screen.getByText("$41,200")).toBe(number);
});
