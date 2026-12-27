// What the form shows from the click until the answer is taken, which for an allowed write is
// once it has run.
import type { Answer, OpenQuestions } from "@dipper/agent/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

it("shows the choice and that Dipper is working at once, before the write is over", async () => {
  const over = Promise.withResolvers<undefined>();
  const sent: (readonly Answer[])[] = [];
  render(
    <QuestionsForm
      open={OPEN}
      onAnswer={async (answers) => {
        sent.push(answers);
        await over.promise;
      }}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: /^Allow/u }));
  expect(sent).toEqual([[{ question: 0, picked: ["Allow"] }]]);
  expect(screen.getByRole("group", { name: "Your answers" }).textContent).toContain("Allow");
  expect(screen.getByRole("status").textContent).toContain("Working on it…");
  expect(screen.queryByRole("radio")).toBeNull();
  await act(async () => {
    over.resolve(undefined);
    await over.promise;
  });
});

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

it("retries the preview without answering the publication", () => {
  let reads = 0;
  const open = {
    ...OPEN,
    questions: OPEN.questions.map((question) => ({
      ...question,
      retryNote: true,
      options: question.options.slice(1),
    })),
  };
  render(
    <QuestionsForm
      open={open}
      onRetryNote={() => {
        reads += 1;
      }}
      onAnswer={async () => Promise.reject(new Error("Not an answer"))}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(reads).toBe(1);
});
