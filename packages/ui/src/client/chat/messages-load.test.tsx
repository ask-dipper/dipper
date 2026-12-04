// @vitest-environment happy-dom
// The Markdown renderer loads with the first answer, not with the page (messages.tsx).
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { AgentAnswer } from "./messages.tsx";

test("an answer draws its Markdown once the renderer has loaded", async () => {
  const { rerender } = render(<AgentAnswer text="Net revenue was **$41,200**." />);
  const answer = screen.getByRole("article");
  expect(answer.textContent).toBe("");
  const number = await screen.findByText("$41,200");
  expect(number.tagName).toBe("SPAN");
  expect(answer.textContent).toBe("Net revenue was $41,200.");
  rerender(<AgentAnswer text="Net revenue was **$41,200**." newest />);
  expect(screen.getByText("$41,200")).toBe(number);
});
