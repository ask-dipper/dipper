// What the form shows from the click until the answer is taken, which for an allowed write is
// once it has run.
import type { Answer, OpenQuestions } from "@dipper/agent/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { QuestionCard } from "./note-question.tsx";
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

it("keeps Don't allow available while checking and ignores late previews of a replaced or closed card", async () => {
  const open = {
    ...OPEN,
    questions: OPEN.questions.map((q) => ({
      ...q,
      checkingNote: true as const,
      options: q.options.slice(1),
    })),
  };
  const requests: AbortSignal[] = [];
  const first = Promise.withResolvers<OpenQuestions>();
  const second = Promise.withResolvers<OpenQuestions>();
  const read = async (_id: string, set: string, signal: AbortSignal) => {
    requests.push(signal);
    return set === open.id ? first.promise : second.promise;
  };
  const card = (id: string) => (
    <QuestionCard
      open={{ ...open, id }}
      conversation="conversation"
      onAnswer={async () => Promise.resolve()}
      read={read}
    />
  );
  const { rerender, unmount } = render(card(open.id));
  rerender(card(open.id));
  expect(requests).toHaveLength(1);
  expect(screen.getByRole("radio", { name: /^Don't allow/u })).toBeDefined();
  expect(screen.queryByRole("radio", { name: /^Allow/u })).toBeNull();
  rerender(card("other"));
  expect(requests[0]?.aborted).toBe(true);
  await act(async () => {
    first.resolve(OPEN);
    await first.promise;
  });
  expect(screen.queryByRole("radio", { name: /^Allow/u })).toBeNull();
  unmount();
  expect(requests[1]?.aborted).toBe(true);
  second.resolve(OPEN);
});

it("retries a failed check once and offers Allow only after it succeeds", async () => {
  const open = {
    ...OPEN,
    questions: OPEN.questions.map((q) => ({
      ...q,
      checkingNote: true as const,
      options: q.options.slice(1),
    })),
  };
  const retry = {
    ...OPEN,
    questions: OPEN.questions.map((q) => ({ ...q, options: q.options.slice(1), retryNote: true })),
  };
  const recovery = Promise.withResolvers<OpenQuestions>();
  let reads = 0;
  render(
    <QuestionCard
      open={open}
      conversation="chat"
      onAnswer={async () => Promise.reject(new Error("Not an answer"))}
      read={async () => (++reads === 1 ? retry : recovery.promise)}
    />,
  );
  const button = await screen.findByRole("button", { name: "Try again" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(screen.queryByRole("radio", { name: /^Allow/u })).toBeNull();
  expect(reads).toBe(2);
  await act(async () => {
    recovery.resolve(OPEN);
    await recovery.promise;
  });
  expect(screen.getByRole("radio", { name: /^Allow/u })).toBeDefined();
});
