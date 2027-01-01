// What the form shows from the click until the answer is taken, which for an allowed write is
// once it has run.
import type { OpenQuestions } from "@dipper/agent/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { QuestionsForm } from "./questions.tsx";

const OPEN: OpenQuestions = {
  id: "write-1",
  kind: "write",
  questions: [
    {
      header: "Permission",
      question: "Publish Big orders?",
      options: [
        { label: "Allow", description: "Adds the metric." },
        { label: "Don't allow", description: "Don't run it." },
      ],
    },
  ],
};

it("brings the form back when the answer didn't reach the server", async () => {
  render(
    <QuestionsForm
      open={OPEN}
      onAnswer={async () => Promise.reject(new Error("The server is away."))}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: /^Allow/u }));
  const allow = await screen.findByRole("radio", { name: /^Allow/u });
  await waitFor(() => {
    expect(document.activeElement).toBe(allow);
  });
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t send your choice.");
  expect(screen.queryByRole("status")).toBeNull();
});
